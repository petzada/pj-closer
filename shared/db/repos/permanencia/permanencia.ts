// Repositório da oferta de permanência (decisão do fundador, 25/11/2026): quem ia cancelar porque
// "ficou caro" e aceitou 30% nas 2 próximas mensalidades. Regras em
// `shared/assinatura/permanencia.ts`.
//
// Quem chama:
// - a janela de cancelamento (`src/app/api/assinatura`): `jaTeveOferta`, `aceitar`, `recusar`;
// - o repositório de assinaturas: `proximaPrevista` e `ligarCobranca` ao abrir a cobrança do
//   cartão, `aoConfirmarPagamento` quando o pagamento entra, `encerrarPrevistas` no cancelamento e
//   no estorno;
// - a cobrança do adicional: `aoConfirmarPagamentoDoAdicional` e afins.
//
// A parcela do Pix Automático (a Woovi cobra o valor cheio) sai de `prevista` para `aplicada` e a
// pendência da devolução mora só na fila única `devolucoes_de_pix` (origem
// `desconto_de_permanencia`, `referencia` = id da parcela): a lista de Alertas, o "Já devolvi", o
// aviso da Woovi e o desconto no reembolso leem e gravam lá (`shared/db/repos/devolucoes`).
//
// Idempotência: a oferta é única por conta (restrição no banco) e as parcelas únicas por
// (oferta, ordem). Toda mudança de estado confere o estado anterior no próprio `update`, então o
// mesmo fato repetido (aviso do provedor entregue de novo) não muda nada nem repete o aviso.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, count, eq, inArray, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm'
import {
  PARCELAS_DA_PERMANENCIA,
  PERCENTUAL_DA_PERMANENCIA,
  permanenciaValidaAte,
  valorDoDescontoDePermanencia,
} from '../../../assinatura/permanencia'
import type { MeioDePagamento } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, type Linha } from '../../dono'
import { campanhas, conversas, descontosDePermanencia, ofertasDePermanencia } from '../../esquema'
import { repositorioDeCampanhas } from '../campanhas/campanhas'
import { repositorioDeDevolucoes } from '../devolucoes/devolucoes'
import { avisarDescontoDoPixADevolver, avisarPermanenciaAceita } from '../fundador/avisos'

export type OfertaDePermanencia = Linha<typeof ofertasDePermanencia>
export type DescontoDePermanencia = Linha<typeof descontosDePermanencia>

export interface PermanenciaDaConta {
  oferta: OfertaDePermanencia
  /** As parcelas, na ordem (vazio quando a oferta foi recusada). */
  descontos: DescontoDePermanencia[]
}

export type ResultadoDaAceitacao =
  | { resultado: 'aceita'; permanencia: PermanenciaDaConta }
  /** O mesmo pedido de novo: a oferta já estava aceita. */
  | { resultado: 'repetida'; permanencia: PermanenciaDaConta }
  /** A conta já tinha recusado a oferta (cancelou depois de vê-la). */
  | { resultado: 'ja_usada' }

/** O pagamento como o repositório de assinaturas o conhece. */
interface PagamentoConfirmado {
  id: string
  assinaturaId: string
  meio: MeioDePagamento
  valorCentavos: number
  pagoEm: Instante | null
}

export function repositorioDePermanencia(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function obter(): Promise<PermanenciaDaConta | null> {
    const oferta = await escopo.primeiro(ofertasDePermanencia)
    if (!oferta) return null
    // Só as parcelas da mensalidade da assinatura: as dos adicionais (`adicionalId`) têm leitura
    // própria (`descontosDoAdicional`) e nunca entram na cobrança da assinatura.
    const descontos = await escopo
      .selecionar(
        descontosDePermanencia,
        and(
          eq(descontosDePermanencia.ofertaId, oferta.id),
          isNull(descontosDePermanencia.adicionalId),
        ) as SQL,
      )
      .orderBy(asc(descontosDePermanencia.ordem))
    return { oferta, descontos }
  }

  /** A próxima parcela ainda não cobrada, se a oferta aceita ainda vale para esta assinatura. */
  async function proximaPrevista(
    assinaturaId: string,
    agora: Instante,
  ): Promise<DescontoDePermanencia | null> {
    const atual = await obter()
    if (
      !atual ||
      atual.oferta.aceitaEm === null ||
      atual.oferta.assinaturaId !== assinaturaId ||
      (atual.oferta.validaAte !== null && agora > atual.oferta.validaAte)
    ) {
      return null
    }
    return atual.descontos.find((d) => d.estado === 'prevista') ?? null
  }

  async function mudarEstado(
    descontoId: string,
    de: DescontoDePermanencia['estado'][],
    para: Partial<DescontoDePermanencia>,
    agora: Instante,
  ): Promise<DescontoDePermanencia | null> {
    const [linha] = (await escopo
      .atualizar(
        descontosDePermanencia,
        { ...para, atualizadoEm: agora },
        and(
          eq(descontosDePermanencia.id, descontoId),
          inArray(descontosDePermanencia.estado, de),
        ) as SQL,
      )
      .returning()) as DescontoDePermanencia[]
    return linha ?? null
  }

  /**
   * A pendência da devolução da parcela do Pix da assinatura mora só na fila única (lista de
   * Alertas, "Já devolvi", aviso da Woovi e desconto no reembolso), com o aviso ao fundador.
   * Repetir não duplica: uma linha por parcela na fila e um aviso por parcela (pela chave).
   */
  async function registrarPendenciaDoPix(
    parcela: DescontoDePermanencia,
    pagamento: Pick<PagamentoConfirmado, 'id' | 'valorCentavos'>,
    agora: Instante,
  ): Promise<void> {
    await repositorioDeDevolucoes(d1, contaId).registrar({
      origem: 'desconto_de_permanencia',
      referencia: parcela.id,
      estado: 'a_devolver',
      valorCentavos: parcela.valorCentavos,
      pagamentoId: pagamento.id,
      agora,
    })
    await avisarDescontoDoPixADevolver(
      d1,
      contaId,
      {
        descontoId: parcela.id,
        ordem: parcela.ordem,
        parcelas: PARCELAS_DA_PERMANENCIA,
        valorCentavos: parcela.valorCentavos,
        pagoCentavos: pagamento.valorCentavos,
      },
      agora,
    )
  }

  return {
    obter,
    proximaPrevista,

    /** A conta já aceitou ou recusou a oferta: ela não aparece mais. */
    async jaTeveOferta(): Promise<boolean> {
      return (await escopo.contar(ofertasDePermanencia)) > 0
    },

    /**
     * Aceita a oferta: grava a oferta e as 2 parcelas previstas num lote só, e avisa o fundador.
     * Quem chama já conferiu a elegibilidade (`podeReceberOfertaDePermanencia`). Repetir devolve a
     * mesma oferta.
     */
    async aceitar(dados: {
      assinaturaId: string
      meio: MeioDePagamento
      precoBaseCentavos: number
      /** Fim do período pago agora: a primeira mensalidade com desconto é a que vence nele. */
      periodoAte: Instante
      agora: Instante
    }): Promise<ResultadoDaAceitacao> {
      const { agora } = dados
      const existente = await obter()
      if (existente) {
        return existente.oferta.aceitaEm === null
          ? { resultado: 'ja_usada' }
          : { resultado: 'repetida', permanencia: existente }
      }
      const ofertaId = crypto.randomUUID()
      const valor = valorDoDescontoDePermanencia(dados.precoBaseCentavos)
      const inserirOferta = escopo
        .inserir(ofertasDePermanencia, {
          id: ofertaId,
          assinaturaId: dados.assinaturaId,
          percentual: PERCENTUAL_DA_PERMANENCIA,
          precoBaseCentavos: dados.precoBaseCentavos,
          aceitaEm: agora,
          validaAte: permanenciaValidaAte(dados.periodoAte),
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
      const parcelas = Array.from({ length: PARCELAS_DA_PERMANENCIA }, (_, i) => ({
        id: crypto.randomUUID(),
        ofertaId,
        ordem: i + 1,
        valorCentavos: valor,
        estado: 'prevista' as const,
        criadoEm: agora,
        atualizadoEm: agora,
      }))
      try {
        await escopo.lote([inserirOferta, escopo.inserir(descontosDePermanencia, parcelas)])
      } catch (erro) {
        // Dois pedidos ao mesmo tempo: o outro gravou a oferta e as parcelas deste batem na chave
        // estrangeira. Vale o que ficou gravado.
        const gravada = await obter()
        if (!gravada) throw erro
        return gravada.oferta.aceitaEm === null
          ? { resultado: 'ja_usada' }
          : { resultado: 'repetida', permanencia: gravada }
      }
      const gravada = await obter()
      if (!gravada || gravada.oferta.id !== ofertaId) {
        return gravada?.oferta.aceitaEm != null
          ? { resultado: 'repetida', permanencia: gravada }
          : { resultado: 'ja_usada' }
      }
      await avisarPermanenciaAceita(
        d1,
        contaId,
        { meio: dados.meio, precoCentavos: dados.precoBaseCentavos, descontoCentavos: valor },
        agora,
      )
      return { resultado: 'aceita', permanencia: gravada }
    },

    /**
     * A pessoa viu a oferta e cancelou mesmo assim: a oferta fica gasta. Não faz nada se a conta já
     * teve a oferta.
     */
    async recusar(dados: {
      assinaturaId: string
      precoBaseCentavos: number
      agora: Instante
    }): Promise<void> {
      await escopo
        .inserir(ofertasDePermanencia, {
          id: crypto.randomUUID(),
          assinaturaId: dados.assinaturaId,
          percentual: PERCENTUAL_DA_PERMANENCIA,
          precoBaseCentavos: dados.precoBaseCentavos,
          recusadaEm: dados.agora,
          criadoEm: dados.agora,
          atualizadoEm: dados.agora,
        })
        .onConflictDoNothing()
    },

    /**
     * Cartão: a cobrança aberta com o desconto fica ligada à parcela, que continua `prevista` até o
     * pagamento entrar. Se a cobrança falhar, a nova tentativa liga a parcela à cobrança nova.
     */
    async ligarCobranca(descontoId: string, pagamentoId: string, agora: Instante): Promise<void> {
      await mudarEstado(descontoId, ['prevista'], { pagamentoId }, agora)
    },

    /** Parcela ligada a este pagamento, se houver. */
    async descontoDoPagamento(pagamentoId: string): Promise<DescontoDePermanencia | null> {
      return escopo.primeiro(
        descontosDePermanencia,
        eq(descontosDePermanencia.pagamentoId, pagamentoId),
      )
    },

    /**
     * Pagamento confirmado. No cartão, a parcela ligada à cobrança vira `aplicada`. No Pix
     * Automático (a Woovi cobra o valor cheio), a próxima parcela prevista vira `aplicada`, ligada a
     * este pagamento, a devolução entra na fila única e o fundador recebe o aviso no Telegram.
     * Repetir não muda nada.
     */
    async aoConfirmarPagamento(
      pagamento: PagamentoConfirmado,
      agora: Instante,
    ): Promise<DescontoDePermanencia | null> {
      const ligada = await escopo.primeiro(
        descontosDePermanencia,
        eq(descontosDePermanencia.pagamentoId, pagamento.id),
      )
      if (ligada) {
        // Pix: a parcela já virou `aplicada`, mas a pendência pode não ter entrado na fila (a
        // gravação caiu entre os dois passos). A repetição do aviso completa; com a pendência lá,
        // não muda nada.
        if (ligada.estado === 'aplicada' && pagamento.meio === 'pix_automatico') {
          await registrarPendenciaDoPix(ligada, pagamento, agora)
          return null
        }
        if (ligada.estado !== 'prevista') return null
        // Cobrança do cartão aberta com o desconto. (No Pix nada fica `prevista` com pagamento.)
        return mudarEstado(ligada.id, ['prevista'], { estado: 'aplicada' }, agora)
      }
      if (pagamento.meio !== 'pix_automatico') return null
      const atual = await obter()
      const pagoEm = pagamento.pagoEm ?? agora
      if (
        !atual ||
        atual.oferta.aceitaEm === null ||
        atual.oferta.assinaturaId !== pagamento.assinaturaId ||
        // Parcela paga antes do aceite (aviso que chegou atrasado) não leva desconto.
        pagoEm < atual.oferta.aceitaEm ||
        (atual.oferta.validaAte !== null && pagoEm > atual.oferta.validaAte)
      ) {
        return null
      }
      const proxima = atual.descontos.find((d) => d.estado === 'prevista')
      if (!proxima) return null
      const marcada = await mudarEstado(
        proxima.id,
        ['prevista'],
        { estado: 'aplicada', pagamentoId: pagamento.id },
        agora,
      )
      if (marcada) await registrarPendenciaDoPix(marcada, pagamento, agora)
      return marcada
    },

    // -----------------------------------------------------------------------------------------
    // Vendedor adicional (seção 16): 30% nas 2 próximas cobranças de cada adicional ativo no aceite.
    // -----------------------------------------------------------------------------------------

    /**
     * Grava as 2 parcelas de cada adicional ativo no aceite da oferta. Idempotente (chave única por
     * oferta, adicional e ordem). Só depois de a oferta estar aceita.
     */
    async aceitarNosAdicionais(
      adicionais: { id: string; precoCentavos: number }[],
      agora: Instante,
    ): Promise<number> {
      const atual = await obter()
      if (!atual || atual.oferta.aceitaEm === null || adicionais.length === 0) return 0
      const parcelas = adicionais.flatMap((a) =>
        Array.from({ length: PARCELAS_DA_PERMANENCIA }, (_, i) => ({
          id: crypto.randomUUID(),
          ofertaId: atual.oferta.id,
          adicionalId: a.id,
          ordem: i + 1,
          valorCentavos: valorDoDescontoDePermanencia(a.precoCentavos),
          estado: 'prevista' as const,
          criadoEm: agora,
          atualizadoEm: agora,
        })),
      )
      const novas = await escopo
        .inserir(descontosDePermanencia, parcelas)
        .onConflictDoNothing()
        .returning()
      return novas.length
    },

    /** As parcelas de um adicional, na ordem. */
    async descontosDoAdicional(adicionalId: string): Promise<DescontoDePermanencia[]> {
      return escopo
        .selecionar(descontosDePermanencia, eq(descontosDePermanencia.adicionalId, adicionalId))
        .orderBy(asc(descontosDePermanencia.ordem))
    },

    /** A próxima parcela do adicional ainda não cobrada, se a oferta segue aceita. */
    async proximaPrevistaDoAdicional(adicionalId: string): Promise<DescontoDePermanencia | null> {
      const oferta = await escopo.primeiro(ofertasDePermanencia)
      if (!oferta || oferta.aceitaEm === null) return null
      const [proxima] = await escopo
        .selecionar(
          descontosDePermanencia,
          and(
            eq(descontosDePermanencia.adicionalId, adicionalId),
            eq(descontosDePermanencia.estado, 'prevista'),
          ) as SQL,
        )
        .orderBy(asc(descontosDePermanencia.ordem))
        .limit(1)
      return proxima ?? null
    },

    /**
     * Pagamento do adicional confirmado. Cartão: a parcela prevista que deu o desconto (o valor pago
     * é o preço menos ela) vira `aplicada`. Pix (a Woovi cobra o valor cheio): a próxima prevista
     * também vira `aplicada` e a devolução entra na fila única, como a da assinatura. Repetir não muda
     * nada (cada estado confere o anterior).
     */
    async aoConfirmarPagamentoDoAdicional(
      pagamento: {
        id: string
        adicionalId: string
        meio: MeioDePagamento
        valorCentavos: number
        precoCentavos: number
      },
      agora: Instante,
    ): Promise<DescontoDePermanencia | null> {
      const oferta = await escopo.primeiro(ofertasDePermanencia)
      if (!oferta || oferta.aceitaEm === null) return null
      const [proxima] = await escopo
        .selecionar(
          descontosDePermanencia,
          and(
            eq(descontosDePermanencia.adicionalId, pagamento.adicionalId),
            eq(descontosDePermanencia.estado, 'prevista'),
          ) as SQL,
        )
        .orderBy(asc(descontosDePermanencia.ordem))
        .limit(1)
      if (!proxima) return null
      if (pagamento.meio === 'cartao') {
        if (pagamento.valorCentavos !== pagamento.precoCentavos - proxima.valorCentavos) return null
        return mudarEstado(proxima.id, ['prevista'], { estado: 'aplicada' }, agora)
      }
      if (pagamento.meio !== 'pix_automatico') return null
      const marcada = await mudarEstado(proxima.id, ['prevista'], { estado: 'aplicada' }, agora)
      if (marcada) {
        // O pagamento do adicional não está em `pagamentos` (a chave estrangeira da fila aponta para
        // lá): a pendência fica sem o pagamento, identificada pela parcela.
        await repositorioDeDevolucoes(d1, contaId).registrar({
          origem: 'desconto_de_permanencia',
          referencia: marcada.id,
          estado: 'a_devolver',
          valorCentavos: marcada.valorCentavos,
          pagamentoId: null,
          agora,
        })
        await avisarDescontoDoPixADevolver(
          d1,
          contaId,
          {
            descontoId: marcada.id,
            ordem: marcada.ordem,
            parcelas: PARCELAS_DA_PERMANENCIA,
            valorCentavos: marcada.valorCentavos,
            pagoCentavos: pagamento.valorCentavos,
          },
          agora,
        )
      }
      return marcada
    },

    /** O adicional foi cancelado, encerrado ou reembolsado: as parcelas não cobradas caem. */
    async encerrarPrevistasDoAdicional(adicionalId: string, agora: Instante): Promise<void> {
      await escopo.atualizar(
        descontosDePermanencia,
        { estado: 'cancelada', atualizadoEm: agora },
        and(
          eq(descontosDePermanencia.adicionalId, adicionalId),
          eq(descontosDePermanencia.estado, 'prevista'),
        ) as SQL,
      )
    },

    /**
     * A assinatura foi cancelada ou estornada: as parcelas que ainda não foram cobradas não valem
     * mais. A devolução de parcela do Pix já paga continua na fila única (o desconto é devido).
     */
    async encerrarPrevistas(agora: Instante): Promise<number> {
      const linhas = await escopo
        .atualizar(
          descontosDePermanencia,
          { estado: 'cancelada', atualizadoEm: agora },
          eq(descontosDePermanencia.estado, 'prevista'),
        )
        .returning()
      return linhas.length
    },
  }
}

// ---------------------------------------------------------------------------------------------
// O que a pessoa perde ao cancelar
// ---------------------------------------------------------------------------------------------

/** Os números da conta que a janela de cancelamento mostra. */
export interface NumerosDaPerda {
  /** Empresas abordadas pelo assistente. */
  abordadas: number
  /** Conversas de verdade: empresas abordadas que responderam. */
  conversas: number
  /** Empresas que chegaram a demonstrar interesse. */
  interessados: number
  /** Vendas marcadas como fechadas e a soma dos valores informados. */
  fechados: number
  valorFechadoCentavos: number
  /** Empresas esperando a abordagem nas campanhas não arquivadas. */
  esperando: number
  /** Campanhas rodando agora (para o atalho de pausar todas). */
  campanhasAtivas: string[]
  /** Campanhas não arquivadas (rodando ou pausadas). */
  campanhas: number
}

export async function numerosDaPerda(d1: D1Database, contaId: IdConta): Promise<NumerosDaPerda> {
  const escopo = daConta(d1, contaId)
  const doBot = eq(conversas.origem, 'bot')
  const somaDeVendas = sql<number>`coalesce(sum(${conversas.valorDaVendaCentavos}), 0)`.mapWith(
    Number,
  )
  const [abordadas, respondidas, interessados, [vendas], campanhasDaConta, esperando] =
    await Promise.all([
      escopo.contar(conversas, and(doBot, isNotNull(conversas.abordadoEm)) as SQL),
      escopo.contar(conversas, and(doBot, isNotNull(conversas.respondeuEm)) as SQL),
      escopo.contar(conversas, and(doBot, isNotNull(conversas.interessadoEm)) as SQL),
      escopo.selecionarCampos(
        { total: count(), valor: somaDeVendas },
        conversas,
        and(doBot, eq(conversas.estagio, 'fechado')) as SQL,
      ),
      escopo
        .selecionar(campanhas, ne(campanhas.estado, 'arquivada'))
        .orderBy(asc(campanhas.prioridade), asc(campanhas.criadoEm)),
      repositorioDeCampanhas(d1, contaId).contarNaFila(),
    ])
  return {
    abordadas,
    conversas: respondidas,
    interessados,
    fechados: vendas?.total ?? 0,
    valorFechadoCentavos: vendas?.valor ?? 0,
    esperando,
    campanhasAtivas: campanhasDaConta.filter((c) => c.estado === 'ativa').map((c) => c.id),
    campanhas: campanhasDaConta.length,
  }
}
