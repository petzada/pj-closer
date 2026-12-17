// Trocas do cartão da assinatura (decisões, seção 20, 09/12/2026). A regra (quem pode trocar, a
// cobrança de validação, a devolução) fica em `shared/pagamento/abacatepay/troca-de-cartao.ts`; aqui
// só as gravações, todas pela conta (`daConta`) e amarradas à chave da cobrança.
//
// Idempotência: cada passo é uma mudança condicional, e só quem a grava segue. Abrir a troca confere
// o teto e a outra troca pendente no mesmo lote atômico do insert; concluir só muda uma troca
// `pendente`; pedir a devolução só grava se ninguém pediu antes. O aviso repetido (ou o aviso e a
// resposta da cobrança chegando juntos) nunca troca o cartão duas vezes nem devolve duas vezes.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, ne, notLike, or, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, type Linha } from '../../dono'
import { assinaturas, trocasDeCartao, type EstadoDaTrocaDeCartao } from '../../esquema'

/** Começo do `erro` da troca cuja devolução falhou (o fundador foi avisado). */
export const PREFIXO_DO_ERRO_DA_DEVOLUCAO = 'devolução: '

export type TrocaDeCartao = Linha<typeof trocasDeCartao>

export interface LimiteDasTrocas {
  /** Quantas tentativas com o cartão (trocas + pagamentos que casam com o padrão) cabem na janela. */
  teto: number
  janelaMs: number
  /** `LIKE` do `pagamentos.id_no_provedor` das tentativas da pessoa que também contam. */
  padraoDosPagamentos: string
  provedor: string
  /** Outra troca pendente criada há menos que isto barra esta. */
  janelaDaPendenteMs: number
}

export function repositorioDeTrocasDeCartao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function porChave(chave: string): Promise<TrocaDeCartao | null> {
    return escopo.primeiro(trocasDeCartao, eq(trocasDeCartao.chave, chave))
  }

  return {
    porChave,

    /** Trocas da conta criadas depois de `desde`, da mais nova para a mais antiga. */
    async desde(desde: Instante): Promise<TrocaDeCartao[]> {
      return escopo
        .selecionar(trocasDeCartao, gt(trocasDeCartao.criadoEm, desde))
        .orderBy(desc(trocasDeCartao.criadoEm))
        .limit(50)
    },

    /** A troca pendente mais nova da conta (sem resposta do provedor), ou `null`. */
    async pendente(): Promise<TrocaDeCartao | null> {
      const [linha] = await escopo
        .selecionar(trocasDeCartao, eq(trocasDeCartao.estado, 'pendente'))
        .orderBy(desc(trocasDeCartao.criadoEm))
        .limit(1)
      return linha ?? null
    },

    /**
     * Alguma troca criada depois de `instante` já valeu (o cartão dela é mais novo que o de uma
     * cobrança daquele instante). Aviso antigo da adesão não regrava o token por cima dela.
     */
    async trocadaDepoisDe(instante: Instante): Promise<boolean> {
      const linhas = await escopo.contar(
        trocasDeCartao,
        and(eq(trocasDeCartao.estado, 'trocado'), gt(trocasDeCartao.criadoEm, instante)),
      )
      return linhas > 0
    },

    /**
     * Grava o cartão da troca na assinatura, numa alteração condicional: só se a assinatura ainda é
     * a da troca, no cartão e sem cancelamento. Devolve se gravou. Não aplica prazos nem troca preço.
     */
    async gravarCartaoNaAssinatura(dados: {
      assinaturaId: string
      provedor: 'abacatepay'
      idNoProvedor: string
      idDoClienteNoProvedor: string | null
      agora: Instante
    }): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          assinaturas,
          {
            provedor: dados.provedor,
            idNoProvedor: dados.idNoProvedor,
            ...(dados.idDoClienteNoProvedor
              ? { idDoClienteNoProvedor: dados.idDoClienteNoProvedor }
              : {}),
            atualizadoEm: dados.agora,
          },
          and(
            eq(assinaturas.id, dados.assinaturaId),
            eq(assinaturas.meio, 'cartao'),
            isNull(assinaturas.canceladaEm),
          ),
        )
        .returning({ id: assinaturas.id })
      return linhas.length > 0
    },

    /** Guarda o cadastro do titular no provedor, criado depois de a troca abrir. */
    async registrarCliente(chave: string, idDoClienteNoProvedor: string, agora: Instante) {
      await escopo.atualizar(
        trocasDeCartao,
        { idDoClienteNoProvedor, atualizadoEm: agora },
        eq(trocasDeCartao.chave, chave),
      )
    },

    /** Desfaz a troca que não chegou ao provedor (nada cobrado): não conta como tentativa. */
    async desfazer(chave: string): Promise<void> {
      await escopo.apagar(
        trocasDeCartao,
        and(
          eq(trocasDeCartao.chave, chave),
          eq(trocasDeCartao.estado, 'pendente'),
          isNull(trocasDeCartao.cobrancaId),
        ),
      )
    },

    /** Outra troca da conta, criada depois desta, já valeu (o cartão dela é o mais novo). */
    async outraValeuDepois(troca: Pick<TrocaDeCartao, 'id' | 'criadoEm'>): Promise<boolean> {
      const linhas = await escopo.contar(
        trocasDeCartao,
        and(
          ne(trocasDeCartao.id, troca.id),
          eq(trocasDeCartao.estado, 'trocado'),
          gt(trocasDeCartao.criadoEm, troca.criadoEm),
        ),
      )
      return linhas > 0
    },

    /**
     * Grava a troca nova só se o limite deixa, de forma atômica (mesmo desenho de
     * `inserirDentroDoLimite` das assinaturas): insere e, no mesmo lote, apaga a linha se a conta
     * passou do teto na janela (trocas e pagamentos com o cartão da pessoa somados) ou se há outra
     * troca pendente recente. Só quem ficou com a linha segue para o provedor.
     */
    async abrir(
      nova: {
        assinaturaId: string
        chave: string
        valorCentavos: number
        idDoClienteNoProvedor: string | null
        agora: Instante
      },
      limite: LimiteDasTrocas,
    ): Promise<TrocaDeCartao | null> {
      const id = crypto.randomUUID()
      const desde = nova.agora - limite.janelaMs
      const pendenteDesde = nova.agora - limite.janelaDaPendenteMs
      // As contagens incluem a linha recém-inserida: acima do teto quer dizer que não cabia.
      const passouDoTeto = sql`((select count(*) from trocas_de_cartao t
          where t.conta_id = ${contaId} and t.criado_em > ${desde})
        + (select count(*) from pagamentos p
          where p.conta_id = ${contaId} and p.provedor = ${limite.provedor}
            and p.id_no_provedor like ${limite.padraoDosPagamentos}
            and p.criado_em > ${desde})) > ${limite.teto}`
      const outraPendente = sql`exists (select 1 from trocas_de_cartao t
        where t.conta_id = ${contaId} and t.estado = 'pendente' and t.id <> ${id}
          and t.criado_em > ${pendenteDesde})`
      const [, , ficou] = await escopo.lote([
        escopo
          .inserir(trocasDeCartao, {
            id,
            assinaturaId: nova.assinaturaId,
            chave: nova.chave,
            valorCentavos: nova.valorCentavos,
            idDoClienteNoProvedor: nova.idDoClienteNoProvedor,
            criadoEm: nova.agora,
            atualizadoEm: nova.agora,
          })
          .onConflictDoNothing(),
        escopo.apagar(
          trocasDeCartao,
          and(eq(trocasDeCartao.id, id), or(passouDoTeto, outraPendente)),
        ),
        escopo.selecionar(trocasDeCartao, eq(trocasDeCartao.id, id)),
      ])
      return (ficou[0] as TrocaDeCartao | undefined) ?? null
    },

    /** Guarda a cobrança do provedor (`card_...`) da troca, se ainda não guardou. */
    async registrarCobranca(chave: string, cobrancaId: string, agora: Instante): Promise<void> {
      await escopo.atualizar(
        trocasDeCartao,
        { cobrancaId, atualizadoEm: agora },
        and(eq(trocasDeCartao.chave, chave), isNull(trocasDeCartao.cobrancaId)),
      )
    },

    /**
     * Fecha a troca pendente com o resultado. Devolve se foi esta chamada que fechou: com o aviso
     * repetido, a segunda chamada encontra a troca já fechada e não faz nada.
     */
    async concluir(
      chave: string,
      estado: Exclude<EstadoDaTrocaDeCartao, 'pendente'>,
      agora: Instante,
      erro: string | null = null,
    ): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          trocasDeCartao,
          { estado, erro: erro?.slice(0, 300) ?? null, atualizadoEm: agora },
          and(eq(trocasDeCartao.chave, chave), eq(trocasDeCartao.estado, 'pendente')),
        )
        .returning({ id: trocasDeCartao.id })
      return linhas.length > 0
    },

    /** Marca que a devolução vai ser pedida. Só quem grava isto pede (uma devolução por troca). */
    async pedirEstorno(chave: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          trocasDeCartao,
          { estornoPedidoEm: agora, atualizadoEm: agora },
          and(
            eq(trocasDeCartao.chave, chave),
            isNull(trocasDeCartao.estornoPedidoEm),
            isNull(trocasDeCartao.estornadaEm),
          ),
        )
        .returning({ id: trocasDeCartao.id })
      return linhas.length > 0
    },

    /** O provedor confirmou a devolução (idempotente: a primeira data fica). */
    async registrarEstorno(chave: string, agora: Instante): Promise<void> {
      await escopo.atualizar(
        trocasDeCartao,
        { estornadaEm: agora, atualizadoEm: agora },
        and(eq(trocasDeCartao.chave, chave), isNull(trocasDeCartao.estornadaEm)),
      )
    },

    /** A devolução falhou: fica o motivo (o fundador foi avisado e devolve à mão). */
    async registrarErroDoEstorno(chave: string, erro: string, agora: Instante): Promise<void> {
      await escopo.atualizar(
        trocasDeCartao,
        { erro: `${PREFIXO_DO_ERRO_DA_DEVOLUCAO}${erro}`.slice(0, 300), atualizadoEm: agora },
        eq(trocasDeCartao.chave, chave),
      )
    },
  }
}

/**
 * Devoluções pedidas até `ate` que não se confirmaram nem falharam (o Worker caiu entre pedir e
 * ouvir a resposta): a conciliação pede de novo (o provedor responde "já reembolsada" se já saiu).
 */
export async function devolucoesDeTrocaPresas(
  d1: D1Database,
  ate: Instante,
  limite: number,
): Promise<TrocaDeCartao[]> {
  return entreContas(d1, 'cobrador do cartão: devoluções de troca de cartão sem confirmação')
    .selecionar(
      trocasDeCartao,
      and(
        lte(trocasDeCartao.estornoPedidoEm, ate),
        isNull(trocasDeCartao.estornadaEm),
        isNotNull(trocasDeCartao.cobrancaId),
        or(
          isNull(trocasDeCartao.erro),
          notLike(trocasDeCartao.erro, `${PREFIXO_DO_ERRO_DA_DEVOLUCAO}%`),
        ),
      ),
    )
    .orderBy(asc(trocasDeCartao.estornoPedidoEm))
    .limit(limite)
}

/** Trocas pendentes de todas as contas criadas até `ate` (conciliação do motor). */
export async function trocasDeCartaoSemResposta(
  d1: D1Database,
  ate: Instante,
  limite: number,
): Promise<TrocaDeCartao[]> {
  return entreContas(d1, 'cobrador do cartão: conciliar trocas de cartão sem resposta do provedor')
    .selecionar(
      trocasDeCartao,
      and(eq(trocasDeCartao.estado, 'pendente'), lte(trocasDeCartao.criadoEm, ate)),
    )
    .orderBy(asc(trocasDeCartao.criadoEm))
    .limit(limite)
}

/** Conta dona de uma troca de cartão, pela chave da cobrança (entrada de avisos do motor). */
export async function contaDaTrocaDeCartao(d1: D1Database, chave: string): Promise<IdConta | null> {
  const [linha] = await entreContas(d1, 'aviso de pagamento: achar a conta pela troca de cartão')
    .selecionarCampos(
      { contaId: trocasDeCartao.contaId },
      trocasDeCartao,
      eq(trocasDeCartao.chave, chave),
    )
    .limit(1)
  return linha?.contaId ?? null
}
