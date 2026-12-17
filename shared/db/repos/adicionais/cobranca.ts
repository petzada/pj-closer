// Cobrança do vendedor adicional (decisões, seção 16; task V3). Grava o que as regras puras de
// `shared/assinatura/adicional.ts` decidem; não fala com provedor de pagamento.
//
// Isolada da assinatura: os pagamentos ficam em `pagamentos_de_adicionais` (nada que lê
// `pagamentos` vê estes: preço de quem volta, reembolso da assinatura, isenção, Meta, indicação,
// e-mails de progresso) e o valor sai sempre de `adicionais.preco_centavos` (R$ 37 travado na compra),
// menos só o desconto de permanência do próprio adicional.
//
// Idempotência: cada fato do provedor é amarrado ao pagamento (`provedor`, `id_no_provedor`, único).
// Concorrência: toda alteração do adicional confere `atualizado_em` (trava otimista) e tenta de novo.
import type { D1Database } from '@cloudflare/workers-types'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import {
  VALIDADE_DA_COMPRA_DO_ADICIONAL_MS,
  avancarAdicional,
  cancelarAdicional,
  confirmarPagamentoDoAdicional,
  desfazerCancelamentoDoAdicional,
  encerrarAdicional,
  falharCobrancaDoAdicional,
  falharCobrancaPelaPessoa,
  motivoParaNaoComprar,
  periodoDoPagamentoDoAdicional,
  type AvisoDoAdicional,
  type DadosDoAdicional,
  type MotivoDaCompraRecusada,
  type MudancaDoAdicional,
} from '../../../assinatura/adicional'
import type { MeioDePagamento, ProvedorDePagamento } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import {
  ESTADOS_QUE_OCUPAM_VAGA,
  MAXIMO_DE_ADICIONAIS,
  PRECO_DO_ADICIONAL_CENTAVOS,
  idVendedor,
  vendedorPrincipalDa,
} from '../../../contratos/vendedor'
import { daConta, entreContas } from '../../dono'
import {
  adicionais,
  assinaturas,
  contas,
  pagamentos,
  pagamentosDeAdicionais,
  vendedores,
} from '../../esquema'
import { repositorioDeAssinaturas } from '../assinaturas/assinaturas'
import { repositorioDeDevolucoes } from '../devolucoes/devolucoes'
import { enfileirarAvisosDoAdicional } from '../emails/emails'
import { avisarAdicionalPago } from '../fundador/avisos'
import { repositorioDePermanencia } from '../permanencia/permanencia'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import type { Adicional, PagamentoDeAdicional } from './adicionais'

const TENTATIVAS_DE_GRAVACAO = 4

/**
 * Uma cobrança deste adicional ainda sem resposta do provedor, criada há menos que isto, barra
 * outra (a conciliação resolve a pendente antes). Mais velha que isso, a conciliação já a tratou.
 */
const JANELA_DA_COBRANCA_PENDENTE_MS = 24 * 60 * 60_000

/**
 * As cobranças no cartão feitas pela pessoa na tela (compra, tentar de novo agora, pagar o vencido)
 * têm a chave `adicional:<id>:compra:<aleatório>`: contam no teto de 3 em 24 h e nunca como a nova
 * tentativa automática.
 */
export const PADRAO_DAS_COBRANCAS_PELA_PESSOA = 'adicional:%:compra:%'

/** Nome do vendedor até a pessoa escolher o dela (na criação, depois do pagamento). */
export const NOME_DO_VENDEDOR_NOVO = 'Novo vendedor'

/** Os campos que as regras puras leem. */
export function dadosDoAdicional(a: Adicional): DadosDoAdicional {
  return {
    origem: a.origem,
    estado: a.estado,
    canceladoEm: a.canceladoEm,
    meio: a.meio,
    periodoAte: a.periodoAte,
    proximaCobrancaEm: a.proximaCobrancaEm,
    novaTentativaEm: a.novaTentativaEm,
    vencidoEm: a.vencidoEm,
    encerradoEm: a.encerradoEm,
    idNoProvedor: a.idNoProvedor,
  }
}

function carimbo(a: Adicional, agora: Instante): Instante {
  return Math.max(agora, a.atualizadoEm + 1)
}

/** Grava só os campos que a máquina de estados decide (nunca o vínculo com o provedor). */
function camposDecididos(d: DadosDoAdicional) {
  return {
    estado: d.estado,
    canceladoEm: d.canceladoEm,
    periodoAte: d.periodoAte,
    proximaCobrancaEm: d.proximaCobrancaEm,
    novaTentativaEm: d.novaTentativaEm,
    vencidoEm: d.vencidoEm,
    encerradoEm: d.encerradoEm,
  }
}

/** Uma cobrança do adicional no provedor (chave da idempotência). */
export interface FatoDoAdicional {
  provedor: ProvedorDePagamento
  idNoProvedor: string
  agora: Instante
}

/** Teto de tentativas conferido no lote que grava a cobrança (compra no cartão). */
export interface LimiteDasCompras {
  teto: number
  janelaMs: number
  /** `LIKE` do `id_no_provedor` das cobranças que contam (`adicional:%:compra:%`). */
  padraoDasTentativas: string
  /** Outra cobrança de adicional pendente da conta criada há menos que isto barra esta. */
  janelaDaPendenteMs: number
}

export type ResultadoDoFatoDoAdicional =
  | {
      resultado: 'aplicado' | 'repetido'
      adicional: Adicional
      avisos: AvisoDoAdicional[]
      /** Primeiro pagamento desta vaga: o vendedor foi ativado agora. */
      primeiraCompra?: boolean
    }
  | { resultado: 'sem_adicional' }
  | { resultado: 'pagamento_desconhecido' }
  /** Pago a menos que o preço (menos o desconto do próprio adicional): conferir à mão. */
  | { resultado: 'valor_divergente'; adicional: Adicional }
  /** Pago com o adicional vencido ou encerrado (ou sem vaga no teto): devolver à mão. */
  | { resultado: 'sem_vaga'; adicional: Adicional }

export type ResultadoDaCompra =
  | { resultado: 'aberta' | 'reaberta'; adicional: Adicional }
  | { resultado: 'recusada'; motivo: MotivoDaCompraRecusada }
  /** Na troca do Pix para o cartão, a parcela do Pix já tinha sido paga (o aviso atrasou). */
  | { resultado: 'ja_paga'; adicional: Adicional }
  /** A compra aberta mudou durante a troca de meio (outro pedido ou aviso): tentar de novo. */
  | { resultado: 'mudou' }

export function repositorioDeCobrancaDosAdicionais(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  const permanencia = repositorioDePermanencia(d1, contaId)

  function obter(adicionalId: string): Promise<Adicional | null> {
    return escopo.primeiro(adicionais, eq(adicionais.id, adicionalId))
  }

  async function pagamentoNoProvedor(
    provedor: ProvedorDePagamento,
    idNoProvedor: string,
  ): Promise<PagamentoDeAdicional | null> {
    return escopo.primeiro(
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.provedor, provedor),
        eq(pagamentosDeAdicionais.idNoProvedor, idNoProvedor),
      ) as SQL,
    )
  }

  async function jaPagou(adicionalId: string, exceto?: string): Promise<boolean> {
    const pagos = await escopo.contar(
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.adicionalId, adicionalId),
        inArray(pagamentosDeAdicionais.estado, ['pago', 'reembolsado']),
        exceto ? ne(pagamentosDeAdicionais.id, exceto) : undefined,
      ) as SQL,
    )
    return pagos > 0
  }

  async function nomeDoVendedor(a: Adicional): Promise<string> {
    const vendedor = await escopo.primeiro(vendedores, eq(vendedores.id, a.vendedorId))
    return vendedor?.nome ?? NOME_DO_VENDEDOR_NOVO
  }

  async function avisar(a: Adicional, avisos: AvisoDoAdicional[], agora: Instante) {
    if (!avisos.some((x) => x === 'cobranca_falhou' || x === 'vencido')) return
    await enfileirarAvisosDoAdicional(
      d1,
      contaId,
      {
        id: a.id,
        vendedor: await nomeDoVendedor(a),
        vendedorId: a.vendedorId,
        novaTentativaEm: a.novaTentativaEm,
        vencidoEm: a.vencidoEm,
      },
      avisos,
      agora,
    )
  }

  /** Grava a decisão com trava otimista. Campos extras (vínculo) vão junto, quando pedidos. */
  async function gravar(
    a: Adicional,
    nova: DadosDoAdicional,
    agora: Instante,
    extras: Partial<Pick<Adicional, 'idNoProvedor' | 'idDoClienteNoProvedor'>> = {},
  ): Promise<boolean> {
    const linhas = await escopo
      .atualizar(
        adicionais,
        { ...camposDecididos(nova), ...extras, atualizadoEm: carimbo(a, agora) },
        and(eq(adicionais.id, a.id), eq(adicionais.atualizadoEm, a.atualizadoEm)) as SQL,
      )
      .returning({ id: adicionais.id })
    return linhas.length > 0
  }

  /** Aplica uma transição pura com trava otimista, relendo e repetindo se outra escrita passou. */
  async function transicionar(
    adicionalId: string,
    agora: Instante,
    decidir: (a: DadosDoAdicional, linha: Adicional) => MudancaDoAdicional,
    extras?: (linha: Adicional) => Partial<Pick<Adicional, 'idNoProvedor'>>,
  ): Promise<ResultadoDoFatoDoAdicional> {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const a = await obter(adicionalId)
      if (!a) return { resultado: 'sem_adicional' }
      const decisao = decidir(dadosDoAdicional(a), a)
      const mais = extras?.(a) ?? {}
      const mudaVinculo = Object.entries(mais).some(
        ([campo, valor]) => a[campo as keyof Adicional] !== valor,
      )
      if (!decisao.mudou && !mudaVinculo) return { resultado: 'repetido', adicional: a, avisos: [] }
      if (await gravar(a, decisao.adicional, agora, mais)) {
        const gravado = (await obter(adicionalId))!
        await avisar(gravado, decisao.avisos, agora)
        if (gravado.estado === 'encerrado' || gravado.canceladoEm !== null) {
          await permanencia.encerrarPrevistasDoAdicional(gravado.id, agora)
        }
        return { resultado: 'aplicado', adicional: gravado, avisos: decisao.avisos }
      }
    }
    throw new Error('O vendedor adicional mudou várias vezes seguidas; tente de novo.')
  }

  /**
   * A compra nunca foi cobrada: sem vínculo no provedor (cópia do cartão ou recorrência do Pix) e
   * sem nenhuma cobrança registrada. Só ela pode mudar de preço.
   */
  async function nuncaCobrada(a: Adicional): Promise<boolean> {
    if (a.idNoProvedor !== null) return false
    return (
      (await escopo.contar(
        pagamentosDeAdicionais,
        eq(pagamentosDeAdicionais.adicionalId, a.id),
      )) === 0
    )
  }

  /**
   * A compra reaberta que nunca foi cobrada passa ao preço de hoje (seção 21: R$ 37 vira R$ 29,90),
   * o mesmo que a tela mostrou (`precoDaProximaCompra`). Já cobrada, fica com o preço gravado.
   */
  async function comPrecoDeHoje(a: Adicional, agora: Instante): Promise<Adicional> {
    if (a.precoCentavos === PRECO_DO_ADICIONAL_CENTAVOS || !(await nuncaCobrada(a))) return a
    await escopo.atualizar(
      adicionais,
      { precoCentavos: PRECO_DO_ADICIONAL_CENTAVOS, atualizadoEm: carimbo(a, agora) },
      and(
        eq(adicionais.id, a.id),
        eq(adicionais.estado, 'pendente'),
        eq(adicionais.atualizadoEm, a.atualizadoEm),
      ) as SQL,
    )
    return (await obter(a.id)) ?? a
  }

  /** Cartão: a cópia do token sai quando a vaga encerra (nenhuma cobrança nova sai dela). */
  const semCopiaDoCartao = (linha: Adicional) =>
    linha.meio === 'cartao' ? { idNoProvedor: null } : {}

  const repositorio = {
    obter,
    pagamentoNoProvedor,
    jaPagou,

    /**
     * O que a conta pode fazer agora quanto a comprar (`null` = pode). Sem o teto atômico. Com
     * `exceto`, a vaga daquele adicional não conta (pagar de novo o vencido reusa a mesma vaga).
     */
    async motivoParaNaoComprar(
      agora: Instante,
      exceto?: string,
    ): Promise<MotivoDaCompraRecusada | null> {
      const [resumo, conta, ocupando] = await Promise.all([
        repositorioDeAssinaturas(d1, contaId).resumo(agora),
        escopo.primeiro(contas),
        escopo.contar(
          adicionais,
          and(
            inArray(adicionais.estado, [...ESTADOS_QUE_OCUPAM_VAGA]),
            exceto ? ne(adicionais.id, exceto) : undefined,
          ) as SQL,
        ),
      ])
      // A compra aberta da própria conta não barra a reabertura dela (ela é reaproveitada).
      const aberta = await repositorio.compraAberta(agora)
      return motivoParaNaoComprar({
        papel: conta?.papel ?? 'cliente',
        situacao: resumo.situacao,
        iniciada: resumo.assinatura?.iniciadaEm != null,
        canceladaEm: resumo.assinatura?.canceladaEm ?? null,
        trialVigente: resumo.trial?.vigente === true,
        ocupandoVaga: ocupando - (aberta && aberta.id !== exceto ? 1 : 0),
      })
    },

    /**
     * Pagar de novo o adicional vencido (seção 16): a assinatura em dia, sem cancelamento pedido,
     * e o vendedor ainda vivo (antes do encerramento e da remoção). A vaga é a mesma, então o teto
     * não barra. `null` = pode.
     */
    async motivoParaReativar(
      a: Adicional,
      agora: Instante,
    ): Promise<MotivoDaCompraRecusada | 'vendedor_encerrado' | null> {
      const vendedor = await escopo.primeiro(vendedores, eq(vendedores.id, a.vendedorId))
      if (!vendedor || vendedor.estado === 'encerrado' || vendedor.apagadoEm !== null)
        return 'vendedor_encerrado'
      return repositorio.motivoParaNaoComprar(agora, a.id)
    },

    /** A compra ainda aberta (pendente e no prazo) da conta, a mais nova. */
    async compraAberta(agora: Instante): Promise<Adicional | null> {
      const [aberta] = await escopo
        .selecionar(
          adicionais,
          and(
            eq(adicionais.estado, 'pendente'),
            eq(adicionais.origem, 'paga'),
            gt(adicionais.novaTentativaEm, agora),
          ) as SQL,
        )
        .orderBy(desc(adicionais.criadoEm))
        .limit(1)
      return aberta ?? null
    },

    /**
     * O preço que a tela de contratar mostra (seção 21): o da compra aberta que já foi cobrada (ou
     * tem a recorrência do Pix esperando o banco), que é o que vai sair; senão, o preço de hoje
     * (`PRECO_DO_ADICIONAL_CENTAVOS`), para o qual `comprar` passa a compra reaberta.
     */
    async precoDaProximaCompra(agora: Instante): Promise<number> {
      const aberta = await repositorio.compraAberta(agora)
      return aberta && !(await nuncaCobrada(aberta))
        ? aberta.precoCentavos
        : PRECO_DO_ADICIONAL_CENTAVOS
    },

    /**
     * Abre a compra de um vendedor adicional: cria o vendedor (que só passa a valer com o pagamento)
     * e a vaga `pendente` (24 h para pagar), com o teto (`MAXIMO_DE_ADICIONAIS`) conferido no próprio lote atômico.
     * Uma compra aberta no prazo é reaproveitada (troca o meio, se mudou). Do Pix para o cartão,
     * primeiro `conferirRecorrencia` confere na Woovi a parcela paga cujo aviso não chegou: paga, o
     * pagamento é aplicado e nada se cobra no cartão (`ja_paga`). Senão, a recorrência é encerrada
     * na Woovi por `encerrarRecorrencia` ANTES de o vínculo sair (sem isso, a autorização aprovada
     * depois cobraria todo mês um vendedor já pago no cartão); se ela falhar, a compra não troca de
     * meio e o erro sobe. A troca tem trava otimista: se a compra mudou no meio, `mudou`. Quem
     * chama confere antes a chave de lançamento.
     */
    async comprar(dados: {
      meio: Exclude<MeioDePagamento, 'isenta'>
      agora: Instante
      /** Aplica a parcela do Pix já paga; `true` se aplicou. Lança se a Woovi não responder. */
      conferirRecorrencia?: (adicional: Adicional) => Promise<boolean>
      encerrarRecorrencia?: (idDaRecorrencia: string) => Promise<void>
    }): Promise<ResultadoDaCompra> {
      const { agora } = dados
      const provedor: ProvedorDePagamento = dados.meio === 'cartao' ? 'abacatepay' : 'woovi'
      const motivo = await repositorio.motivoParaNaoComprar(agora)
      if (motivo) return { resultado: 'recusada', motivo }
      const aberta = await repositorio.compraAberta(agora)
      if (aberta) {
        if (aberta.meio !== dados.meio) {
          if (aberta.meio === 'pix_automatico' && aberta.idNoProvedor) {
            if (!dados.encerrarRecorrencia || !dados.conferirRecorrencia) {
              throw new Error(
                'A compra no Pix precisa da recorrência conferida e encerrada antes de trocar.',
              )
            }
            if (await dados.conferirRecorrencia(aberta)) {
              return { resultado: 'ja_paga', adicional: (await obter(aberta.id))! }
            }
            // O aviso da Woovi pode ter ativado a compra entre a leitura e a conferência (que então
            // pula a parcela já paga): relida, a compra que não está mais pendente e igual não perde
            // a recorrência.
            const relida = await obter(aberta.id)
            if (
              !relida ||
              relida.estado !== 'pendente' ||
              relida.atualizadoEm !== aberta.atualizadoEm
            ) {
              return relida && relida.estado !== 'pendente'
                ? { resultado: 'ja_paga', adicional: relida }
                : { resultado: 'mudou' }
            }
            await dados.encerrarRecorrencia(aberta.idNoProvedor)
          }
          await escopo.atualizar(
            adicionais,
            {
              meio: dados.meio,
              provedor,
              idNoProvedor: null,
              idDoClienteNoProvedor: null,
              atualizadoEm: carimbo(aberta, agora),
            },
            and(
              eq(adicionais.id, aberta.id),
              eq(adicionais.estado, 'pendente'),
              eq(adicionais.atualizadoEm, aberta.atualizadoEm),
            ) as SQL,
          )
          const trocada = await obter(aberta.id)
          if (!trocada || trocada.meio !== dados.meio || trocada.estado !== 'pendente')
            return { resultado: 'mudou' }
          return { resultado: 'reaberta', adicional: await comPrecoDeHoje(trocada, agora) }
        }
        return { resultado: 'reaberta', adicional: await comPrecoDeHoje(aberta, agora) }
      }

      const vendedoresDaConta = repositorioDeVendedores(d1, contaId)
      const janela = await vendedoresDaConta.janela(vendedorPrincipalDa(contaId))
      const vendedorId = idVendedor(crypto.randomUUID())
      const adicionalId = crypto.randomUUID()
      const passouDoTeto = sql`(select count(*) from adicionais x
        where x.conta_id = ${contaId}
          and x.estado in ('pendente', 'ativo', 'em_tentativa', 'vencido')) > ${MAXIMO_DE_ADICIONAIS}`
      const resultado = await escopo.lote([
        vendedoresDaConta.novoAdicional({
          id: vendedorId,
          nome: NOME_DO_VENDEDOR_NOVO,
          janela,
          agora,
        }),
        escopo.inserir(adicionais, {
          id: adicionalId,
          vendedorId,
          origem: 'paga',
          estado: 'pendente',
          meio: dados.meio,
          provedor,
          precoCentavos: PRECO_DO_ADICIONAL_CENTAVOS,
          novaTentativaEm: agora + VALIDADE_DA_COMPRA_DO_ADICIONAL_MS,
          criadoEm: agora,
          atualizadoEm: agora,
        }),
        escopo.apagar(adicionais, and(eq(adicionais.id, adicionalId), passouDoTeto) as SQL),
        escopo.apagar(
          vendedores,
          and(
            eq(vendedores.id, vendedorId),
            sql`not exists (select 1 from adicionais x where x.vendedor_id = ${vendedorId})`,
          ) as SQL,
        ),
        escopo.selecionarCampos({ id: adicionais.id }, adicionais, eq(adicionais.id, adicionalId)),
      ])
      const ficou = resultado[4] as { id: string }[]
      if (ficou.length === 0) return { resultado: 'recusada', motivo: 'teto' }
      return { resultado: 'aberta', adicional: (await obter(adicionalId))! }
    },

    /** Guarda os identificadores no provedor (cópia do cartão, cliente ou recorrência do Pix). */
    async vincularProvedor(
      adicionalId: string,
      dados: {
        idNoProvedor?: string | null
        idDoClienteNoProvedor?: string | null
        /** Os 4 últimos dígitos do cartão que o provedor devolveu na cobrança aprovada. */
        finalDoCartao?: string | null
        agora: Instante
      },
    ): Promise<void> {
      const a = await obter(adicionalId)
      if (!a) return
      await escopo.atualizar(
        adicionais,
        {
          ...(dados.idNoProvedor !== undefined ? { idNoProvedor: dados.idNoProvedor } : {}),
          ...(dados.idDoClienteNoProvedor !== undefined
            ? { idDoClienteNoProvedor: dados.idDoClienteNoProvedor }
            : {}),
          ...(dados.finalDoCartao !== undefined ? { finalDoCartao: dados.finalDoCartao } : {}),
          atualizadoEm: carimbo(a, dados.agora),
        },
        eq(adicionais.id, a.id),
      )
    },

    /**
     * Troca o meio do adicional vencido que a pessoa vai pagar de novo por outro meio (o cartão no
     * lugar do Pix, ou o contrário). O vínculo antigo sai (quem chama já encerrou a recorrência do
     * Pix na Woovi). Só no vencido: a vaga em dia nunca troca de meio por aqui.
     */
    async trocarMeioDoVencido(
      adicionalId: string,
      meio: 'cartao' | 'pix_automatico',
      agora: Instante,
    ): Promise<Adicional | null> {
      const a = await obter(adicionalId)
      if (!a) return null
      if (a.meio === meio) return a
      if (avancarAdicional(dadosDoAdicional(a), agora).adicional.estado !== 'vencido') return null
      await escopo.atualizar(
        adicionais,
        {
          meio,
          provedor: meio === 'cartao' ? 'abacatepay' : 'woovi',
          idNoProvedor: null,
          idDoClienteNoProvedor: null,
          finalDoCartao: null,
          atualizadoEm: carimbo(a, agora),
        },
        and(eq(adicionais.id, a.id), eq(adicionais.atualizadoEm, a.atualizadoEm)) as SQL,
      )
      const depois = await obter(adicionalId)
      return depois?.meio === meio ? depois : null
    },

    /**
     * Vincula a recorrência nova só se o vínculo ainda é o visto antes de criá-la (dois inícios do
     * Pix ao mesmo tempo): `false` para quem perdeu a corrida, que cancela a dele na Woovi.
     */
    async vincularRecorrenciaSe(
      adicionalId: string,
      dados: {
        idNoProvedor: string
        esperado: string | null
        agora: Instante
        /** Pagar de novo o vencido: a marca de cancelamento sai junto (a pessoa quer continuar). */
        limparCancelamento?: boolean
      },
    ): Promise<boolean> {
      const a = await obter(adicionalId)
      if (!a || a.idNoProvedor !== dados.esperado) return false
      const gravadas = await escopo
        .atualizar(
          adicionais,
          {
            idNoProvedor: dados.idNoProvedor,
            ...(dados.limparCancelamento ? { canceladoEm: null } : {}),
            atualizadoEm: carimbo(a, dados.agora),
          },
          and(
            eq(adicionais.id, a.id),
            dados.esperado === null
              ? isNull(adicionais.idNoProvedor)
              : eq(adicionais.idNoProvedor, dados.esperado),
          ) as SQL,
        )
        .returning({ id: adicionais.id })
      return gravadas.length > 0
    },

    /**
     * Registra a cobrança aberta no provedor, antes do resultado, e devolve o valor: o preço
     * travado no adicional, menos a parcela de permanência dele no cartão (nunca um valor do
     * navegador). Na renovação tira o adicional das cobranças devidas até o resultado. Com
     * `limite` (compra no cartão), a linha só fica se a conta estiver abaixo do teto de 3 em 24 h e
     * sem outra cobrança de adicional pendente recente, no mesmo lote atômico. Sempre: outra
     * cobrança pendente recente DESTE adicional barra a nova (a nova tentativa automática e o
     * "tentar de novo agora" ao mesmo tempo nunca cobram duas vezes). `null`: não ficou.
     */
    async registrarCobrancaCriada(
      adicionalId: string,
      fato: FatoDoAdicional,
      limite?: LimiteDasCompras,
    ): Promise<{ pagamento: PagamentoDeAdicional; valorCentavos: number } | null> {
      const a = await obter(adicionalId)
      if (!a || a.origem !== 'paga' || !a.meio || a.meio === 'isenta') return null
      const atual = avancarAdicional(dadosDoAdicional(a), fato.agora).adicional
      const renovacao = atual.periodoAte !== null
      const periodo = renovacao ? periodoDoPagamentoDoAdicional(atual, fato.agora) : null
      const desconto =
        a.meio === 'cartao' && renovacao && a.canceladoEm === null
          ? await permanencia.proximaPrevistaDoAdicional(a.id)
          : null
      const valorCentavos = a.precoCentavos - (desconto?.valorCentavos ?? 0)
      const nova = {
        id: crypto.randomUUID(),
        adicionalId: a.id,
        provedor: fato.provedor,
        meio: a.meio,
        idNoProvedor: fato.idNoProvedor,
        valorCentavos,
        estado: 'pendente' as const,
        tentativa: a.estado === 'em_tentativa' ? 2 : 1,
        periodoDe: periodo?.periodoDe ?? null,
        periodoAte: periodo?.periodoAte ?? null,
        criadoEm: fato.agora,
        atualizadoEm: fato.agora,
      }
      const mesmaPendente = sql`exists (select 1 from pagamentos_de_adicionais p
        where p.conta_id = ${contaId} and p.adicional_id = ${a.id}
          and p.estado = 'pendente' and p.id <> ${nova.id}
          and p.criado_em > ${fato.agora - JANELA_DA_COBRANCA_PENDENTE_MS})`
      let barrar: SQL = mesmaPendente
      if (limite) {
        const desde = fato.agora - limite.janelaMs
        const pendenteDesde = fato.agora - limite.janelaDaPendenteMs
        const passouDoTeto = sql`(select count(*) from pagamentos_de_adicionais p
          where p.conta_id = ${contaId} and p.provedor = ${fato.provedor}
            and p.id_no_provedor like ${limite.padraoDasTentativas}
            and p.criado_em > ${desde}) > ${limite.teto}`
        const outraPendente = sql`exists (select 1 from pagamentos_de_adicionais p
          where p.conta_id = ${contaId} and p.provedor = ${fato.provedor}
            and p.estado = 'pendente' and p.id <> ${nova.id}
            and p.criado_em > ${pendenteDesde})`
        barrar = or(mesmaPendente, passouDoTeto, outraPendente) as SQL
      }
      const lote = await escopo.lote([
        escopo.inserir(pagamentosDeAdicionais, nova).onConflictDoNothing(),
        escopo.apagar(
          pagamentosDeAdicionais,
          and(eq(pagamentosDeAdicionais.id, nova.id), barrar) as SQL,
        ),
        escopo.selecionarCampos(
          { id: pagamentosDeAdicionais.id },
          pagamentosDeAdicionais,
          eq(pagamentosDeAdicionais.id, nova.id),
        ),
      ])
      if ((lote[2] as unknown[]).length === 0) return null
      if (renovacao) {
        await escopo.atualizar(
          adicionais,
          { proximaCobrancaEm: null, atualizadoEm: carimbo(a, fato.agora) },
          eq(adicionais.id, a.id),
        )
      }
      const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
      return pagamento ? { pagamento, valorCentavos: pagamento.valorCentavos } : null
    },

    /** Desfaz a cobrança gravada que nunca chegou ao provedor (só se continua pendente). */
    async desfazerCobrancaNaoEnviada(fato: Omit<FatoDoAdicional, 'agora'>): Promise<void> {
      await escopo.apagar(
        pagamentosDeAdicionais,
        and(
          eq(pagamentosDeAdicionais.provedor, fato.provedor),
          eq(pagamentosDeAdicionais.idNoProvedor, fato.idNoProvedor),
          eq(pagamentosDeAdicionais.estado, 'pendente'),
        ) as SQL,
      )
    },

    /**
     * Pagamento confirmado pelo provedor (já conferido na API dele). Ativa (primeira compra) ou
     * renova o adicional pelo período do pagamento. Repetir não muda nada.
     *
     * A compra que expirou sem pagamento (Pix que chegou depois das 24 h) é reaberta se ainda cabe
     * no teto e a assinatura está em dia; senão, `sem_vaga` (o fundador devolve à mão).
     */
    async registrarPagamentoConfirmado(
      fato: FatoDoAdicional & { adicionalId: string; valorCentavos: number; pagoEm: Instante },
    ): Promise<ResultadoDoFatoDoAdicional> {
      const { agora } = fato
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const a = await obter(fato.adicionalId)
        if (!a) return { resultado: 'sem_adicional' }
        let pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
        if (pagamento && pagamento.adicionalId !== a.id)
          return { resultado: 'pagamento_desconhecido' }
        if (pagamento?.estado === 'reembolsado') {
          return { resultado: 'repetido', adicional: a, avisos: [] }
        }
        const atual = avancarAdicional(dadosDoAdicional(a), agora).adicional
        if (pagamento?.estado !== 'pago') {
          const periodo =
            pagamento?.periodoDe != null && pagamento.periodoAte != null
              ? { periodoDe: pagamento.periodoDe, periodoAte: pagamento.periodoAte }
              : periodoDoPagamentoDoAdicional(atual, fato.pagoEm)
          await escopo
            .inserir(pagamentosDeAdicionais, {
              id: crypto.randomUUID(),
              adicionalId: a.id,
              provedor: fato.provedor,
              meio: a.meio ?? 'cartao',
              idNoProvedor: fato.idNoProvedor,
              valorCentavos: fato.valorCentavos,
              estado: 'pago',
              periodoDe: periodo.periodoDe,
              periodoAte: periodo.periodoAte,
              pagoEm: fato.pagoEm,
              criadoEm: agora,
              atualizadoEm: agora,
            })
            .onConflictDoUpdate({
              target: [pagamentosDeAdicionais.provedor, pagamentosDeAdicionais.idNoProvedor],
              set: {
                estado: 'pago',
                valorCentavos: fato.valorCentavos,
                periodoDe: periodo.periodoDe,
                periodoAte: periodo.periodoAte,
                pagoEm: fato.pagoEm,
                erro: null,
                atualizadoEm: agora,
              },
              setWhere: and(
                eq(pagamentosDeAdicionais.contaId, contaId),
                inArray(pagamentosDeAdicionais.estado, ['pendente', 'falhou']),
              ),
            })
          pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
          if (!pagamento) return { resultado: 'pagamento_desconhecido' }
        }
        if (pagamento.estado !== 'pago' || pagamento.periodoAte === null) {
          return { resultado: 'repetido', adicional: a, avisos: [] }
        }
        // Só o desconto de permanência do próprio adicional baixa o mínimo.
        const desconto =
          a.meio === 'cartao' ? await permanencia.proximaPrevistaDoAdicional(a.id) : null
        const minimo = a.precoCentavos - (desconto?.valorCentavos ?? 0)
        if (pagamento.valorCentavos < minimo) return { resultado: 'valor_divergente', adicional: a }

        const nuncaPago = !(await jaPagou(a.id, pagamento.id))
        // Compra expirada sem pagamento, sem cancelamento: reabre se ainda couber.
        if (atual.estado === 'encerrado' && nuncaPago && a.canceladoEm === null) {
          if (await repositorio.reabrirCompraExpirada(a, agora)) continue
          return { resultado: 'sem_vaga', adicional: a }
        }
        // Vencido: a pessoa pagou de novo (seção 16). A mesma vaga volta se a assinatura está em
        // dia e o vendedor ainda não foi encerrado; senão, `sem_vaga` (o fundador devolve à mão).
        const podeReativar =
          atual.estado === 'vencido' &&
          a.origem === 'paga' &&
          (await repositorio.motivoParaReativar(a, agora)) === null
        const decisao = confirmarPagamentoDoAdicional(dadosDoAdicional(a), {
          periodoAte: pagamento.periodoAte,
          agora,
          podeReativar,
        })
        if (decisao.resultado === 'sem_vaga') return { resultado: 'sem_vaga', adicional: a }
        if (!decisao.mudou) return { resultado: 'repetido', adicional: a, avisos: [] }
        if (await gravar(a, decisao.adicional, agora)) {
          const gravado = (await obter(a.id))!
          await permanencia.aoConfirmarPagamentoDoAdicional(
            {
              id: pagamento.id,
              adicionalId: a.id,
              meio: pagamento.meio,
              valorCentavos: pagamento.valorCentavos,
              precoCentavos: a.precoCentavos,
            },
            agora,
          )
          let primeiraCompra = false
          if (nuncaPago) {
            primeiraCompra = await repositorioDeVendedores(d1, contaId).ativarAdicional(
              a.vendedorId,
              agora,
            )
            await avisarAdicionalPago(
              d1,
              contaId,
              {
                pagamentoId: pagamento.id,
                valorCentavos: pagamento.valorCentavos,
                meio: pagamento.meio,
              },
              agora,
            )
          }
          return {
            resultado: 'aplicado',
            adicional: gravado,
            avisos: decisao.avisos,
            primeiraCompra,
          }
        }
      }
      throw new Error('O vendedor adicional mudou várias vezes seguidas; tente de novo.')
    },

    /**
     * Compra que expirou sem pagamento e cujo Pix chegou depois: volta a `pendente` se a conta ainda
     * pode ter o adicional e o teto (conferido no próprio comando) deixa. `true` se reabriu.
     */
    async reabrirCompraExpirada(a: Adicional, agora: Instante): Promise<boolean> {
      const motivo = await repositorio.motivoParaNaoComprar(agora)
      if (motivo && motivo !== 'teto') return false
      const cabe = sql`(select count(*) from adicionais x
        where x.conta_id = ${contaId} and x.id <> ${a.id}
          and x.estado in ('pendente', 'ativo', 'em_tentativa', 'vencido')) < ${MAXIMO_DE_ADICIONAIS}`
      const reabertas = await escopo
        .atualizar(
          adicionais,
          {
            estado: 'pendente',
            encerradoEm: null,
            novaTentativaEm: agora + VALIDADE_DA_COMPRA_DO_ADICIONAL_MS,
            atualizadoEm: carimbo(a, agora),
          },
          and(eq(adicionais.id, a.id), eq(adicionais.atualizadoEm, a.atualizadoEm), cabe) as SQL,
        )
        .returning({ id: adicionais.id })
      return reabertas.length > 0
    },

    /**
     * Cobrança recusada pelo provedor. A primeira falha do período abre a nova tentativa em um dia
     * (com o e-mail); a falha da nova tentativa, ou a recusa definitiva do Pix, vence o adicional.
     * Na compra a vaga não muda (a pessoa pode tentar outro cartão). Cada cobrança conta uma vez.
     */
    async registrarFalhaDeCobranca(
      fato: FatoDoAdicional & {
        adicionalId: string
        valorCentavos?: number
        erro?: string | null
        definitiva?: boolean
        /**
         * Cobrança feita pela pessoa na tela (compra, tentar de novo agora, pagar o vencido): a
         * recusa não conta como a nova tentativa automática nem vence o adicional.
         */
        pelaPessoa?: boolean
      },
    ): Promise<ResultadoDoFatoDoAdicional> {
      const a = await obter(fato.adicionalId)
      if (!a) return { resultado: 'sem_adicional' }
      const erro = fato.erro?.slice(0, 500) ?? null
      const atual = avancarAdicional(dadosDoAdicional(a), fato.agora).adicional
      const periodo =
        atual.periodoAte !== null ? periodoDoPagamentoDoAdicional(atual, fato.agora) : null
      const [marcada] = await escopo
        .inserir(pagamentosDeAdicionais, {
          id: crypto.randomUUID(),
          adicionalId: a.id,
          provedor: fato.provedor,
          meio: a.meio ?? 'cartao',
          idNoProvedor: fato.idNoProvedor,
          valorCentavos: fato.valorCentavos ?? a.precoCentavos,
          estado: 'falhou',
          periodoDe: periodo?.periodoDe ?? null,
          periodoAte: periodo?.periodoAte ?? null,
          falhouEm: fato.agora,
          erro,
          criadoEm: fato.agora,
          atualizadoEm: fato.agora,
        })
        .onConflictDoUpdate({
          target: [pagamentosDeAdicionais.provedor, pagamentosDeAdicionais.idNoProvedor],
          set: { estado: 'falhou', falhouEm: fato.agora, erro, atualizadoEm: fato.agora },
          setWhere: and(
            eq(pagamentosDeAdicionais.contaId, contaId),
            eq(pagamentosDeAdicionais.estado, 'pendente'),
          ),
        })
        .returning()
      if (!marcada) return { resultado: 'repetido', adicional: a, avisos: [] }
      if (fato.pelaPessoa) {
        return transicionar(a.id, fato.agora, (dados) =>
          falharCobrancaPelaPessoa(dados, fato.agora),
        )
      }
      const falhasNoPeriodo =
        marcada.periodoDe === null
          ? 1
          : await escopo.contar(
              pagamentosDeAdicionais,
              and(
                eq(pagamentosDeAdicionais.adicionalId, a.id),
                eq(pagamentosDeAdicionais.estado, 'falhou'),
                eq(pagamentosDeAdicionais.periodoDe, marcada.periodoDe),
                // As tentativas da pessoa na tela não contam como a nova tentativa automática.
                sql`${pagamentosDeAdicionais.idNoProvedor} not like ${PADRAO_DAS_COBRANCAS_PELA_PESSOA}`,
              ) as SQL,
            )
      return transicionar(a.id, fato.agora, (dados) =>
        falharCobrancaDoAdicional(dados, {
          agora: fato.agora,
          falhasNoPeriodo,
          definitiva: fato.definitiva,
        }),
      )
    },

    /**
     * A cobrança pela tela não chegou ao provedor (nada foi cobrado): a nova tentativa automática,
     * que a cobrança aberta tinha tirado da lista, volta a valer.
     */
    async devolverNovaTentativa(adicionalId: string, agora: Instante) {
      return transicionar(adicionalId, agora, (dados) => falharCobrancaPelaPessoa(dados, agora))
    },

    /**
     * A renovação no cartão espera a assinatura em nova tentativa: o adicional fica em tentativa
     * enquanto ela tenta, sem vencer antes dela (a cobrança volta a ser conferida na próxima rodada).
     */
    async esperarAssinatura(adicionalId: string, ate: Instante, agora: Instante): Promise<void> {
      await transicionar(adicionalId, agora, (dados) => {
        const a = avancarAdicional(dados, agora).adicional
        if (a.estado !== 'em_tentativa' && a.estado !== 'ativo')
          return { adicional: dados, mudou: false, avisos: [] }
        const novaTentativaEm = Math.max(a.novaTentativaEm ?? 0, ate)
        const depois = { ...a, estado: 'em_tentativa' as const, novaTentativaEm }
        return { adicional: depois, mudou: true, avisos: [] }
      })
    },

    /**
     * Cancelamento do adicional pela pessoa (sem desconto, seção 16). Não há mais cobrança; o
     * vendedor segue até o fim do período pago. Nunca grava `contas.cancelada_em` nem `apagar_em`.
     * No cartão a cópia do token fica até o fim, para o "desfazer" no período.
     */
    async registrarCancelamento(adicionalId: string, agora: Instante) {
      return transicionar(adicionalId, agora, (dados) => cancelarAdicional(dados, agora))
    },

    /** Desfaz o cancelamento no período pago (cartão com a cópia do token ainda guardada). */
    async desfazerCancelamento(adicionalId: string, agora: Instante) {
      return transicionar(adicionalId, agora, (dados) =>
        desfazerCancelamentoDoAdicional(dados, agora),
      )
    },

    /** Aplica os prazos vencidos (rotina). No encerramento, a cópia do cartão sai. */
    async aplicarPrazos(adicionalId: string, agora: Instante) {
      return transicionar(
        adicionalId,
        agora,
        (dados) => avancarAdicional(dados, agora),
        (linha) =>
          avancarAdicional(dadosDoAdicional(linha), agora).adicional.estado === 'encerrado'
            ? semCopiaDoCartao(linha)
            : {},
      )
    },

    /** Encerra na hora (reembolso, estorno, isenção removida, vaga liberada removida). */
    async encerrar(adicionalId: string, agora: Instante) {
      return transicionar(
        adicionalId,
        agora,
        (dados) => encerrarAdicional(dados, agora),
        semCopiaDoCartao,
      )
    },

    /**
     * Estorno de um pagamento do adicional (reembolso pelo painel, devolução no provedor, contestação
     * perdida): o pagamento vira reembolsado e só este vendedor encerra na hora. Repetir não muda.
     */
    async registrarEstorno(fato: FatoDoAdicional): Promise<ResultadoDoFatoDoAdicional> {
      const marcados = await escopo
        .atualizar(
          pagamentosDeAdicionais,
          { estado: 'reembolsado', reembolsadoEm: fato.agora, atualizadoEm: fato.agora },
          and(
            eq(pagamentosDeAdicionais.provedor, fato.provedor),
            eq(pagamentosDeAdicionais.idNoProvedor, fato.idNoProvedor),
            eq(pagamentosDeAdicionais.estado, 'pago'),
          ) as SQL,
        )
        .returning({ adicionalId: pagamentosDeAdicionais.adicionalId })
      if (marcados.length === 0) {
        const pagamento = await pagamentoNoProvedor(fato.provedor, fato.idNoProvedor)
        const a = pagamento ? await obter(pagamento.adicionalId) : null
        if (pagamento?.estado === 'reembolsado' && a) {
          return { resultado: 'repetido', adicional: a, avisos: [] }
        }
        return { resultado: 'pagamento_desconhecido' }
      }
      return repositorio.encerrar(marcados[0]!.adicionalId, fato.agora)
    },

    /**
     * Cascata do cancelamento da assinatura (ou do vencimento dela): cada adicional pago e sem
     * cancelamento é cancelado no mesmo pedido, e a cópia do token do cartão sai. Devolve as
     * recorrências do Pix a cancelar na Woovi (quem chama cancela; a rotina de cobrança refaz).
     */
    async cancelarTodosEmCascata(agora: Instante): Promise<string[]> {
      const vivos = await escopo.selecionar(
        adicionais,
        and(
          eq(adicionais.origem, 'paga'),
          isNull(adicionais.canceladoEm),
          ne(adicionais.estado, 'encerrado'),
        ) as SQL,
      )
      const recorrencias: string[] = []
      for (const vivo of vivos) {
        await transicionar(
          vivo.id,
          agora,
          (dados) => cancelarAdicional(dados, agora),
          semCopiaDoCartao,
        )
        if (vivo.meio === 'pix_automatico' && vivo.idNoProvedor)
          recorrencias.push(vivo.idNoProvedor)
      }
      return recorrencias
    },

    /**
     * Cascata do reembolso ou estorno da assinatura e da isenção removida: encerra todos os
     * adicionais da conta na hora (pagos e liberados), sem devolver os R$ 37 (o fundador decide).
     * Devolve as recorrências do Pix a cancelar na Woovi.
     */
    async encerrarTodos(agora: Instante): Promise<string[]> {
      const vivos = await escopo.selecionar(adicionais, ne(adicionais.estado, 'encerrado'))
      const recorrencias: string[] = []
      for (const vivo of vivos) {
        await repositorio.encerrar(vivo.id, agora)
        if (vivo.meio === 'pix_automatico' && vivo.idNoProvedor)
          recorrencias.push(vivo.idNoProvedor)
      }
      return recorrencias
    },

    /** O último pagamento recebido (pago ou reembolsado) de um adicional: o alvo do reembolso. */
    async ultimoPagamento(adicionalId: string): Promise<PagamentoDeAdicional | null> {
      const [ultimo] = await escopo
        .selecionar(
          pagamentosDeAdicionais,
          and(
            eq(pagamentosDeAdicionais.adicionalId, adicionalId),
            inArray(pagamentosDeAdicionais.estado, ['pago', 'reembolsado']),
          ) as SQL,
        )
        .orderBy(desc(pagamentosDeAdicionais.pagoEm), desc(pagamentosDeAdicionais.criadoEm))
        .limit(1)
      return ultimo ?? null
    },

    /**
     * Desconto de permanência deste adicional já devolvido à mão depois deste pagamento (o maior,
     * nunca a soma). Lê a fila única das devoluções (`devolucoes_de_pix`).
     */
    async descontoJaDevolvido(pagamento: Pick<PagamentoDeAdicional, 'adicionalId' | 'pagoEm'>) {
      return repositorioDeDevolucoes(d1, contaId).descontoDoAdicionalJaDevolvido(
        pagamento.adicionalId,
        pagamento.pagoEm ?? 0,
      )
    },

    /** Pagamentos recentes de adicionais da conta (para o teto e a cobrança pendente). */
    async recentes(limite = 40): Promise<PagamentoDeAdicional[]> {
      return escopo
        .selecionar(pagamentosDeAdicionais)
        .orderBy(desc(pagamentosDeAdicionais.criadoEm))
        .limit(limite)
    },
  }
  return repositorio
}

// ---------------------------------------------------------------------------------------------
// Consultas da plataforma (atravessam contas): rotina de cobrança, avisos e painel
// ---------------------------------------------------------------------------------------------

export interface MudancaDoAdicionalPorPrazo {
  contaId: IdConta
  adicionalId: string
  de: string
  para: string
  avisos: AvisoDoAdicional[]
}

/**
 * Prazos dos adicionais: compra expirada, fim do período, fim da nova tentativa, fim dos 7 dias do
 * vencido. Grava e põe na fila os e-mails (cobrança recusada e vencimento).
 */
export async function aplicarPrazosDosAdicionais(
  d1: D1Database,
  agora: Instante,
  limite = 200,
): Promise<MudancaDoAdicionalPorPrazo[]> {
  const escopo = entreContas(d1, 'rotina de prazos dos vendedores adicionais')
  const candidatos = await escopo
    .selecionar(
      adicionais,
      and(
        ne(adicionais.estado, 'encerrado'),
        eq(adicionais.origem, 'paga'),
        or(
          lte(adicionais.periodoAte, agora),
          lte(adicionais.novaTentativaEm, agora),
          lte(adicionais.vencidoEm, agora),
        ),
      ) as SQL,
    )
    .limit(limite)
  const mudancas: MudancaDoAdicionalPorPrazo[] = []
  for (const a of candidatos) {
    if (!avancarAdicional(dadosDoAdicional(a), agora).mudou) continue
    const r = await repositorioDeCobrancaDosAdicionais(d1, a.contaId).aplicarPrazos(a.id, agora)
    if (r.resultado === 'aplicado') {
      mudancas.push({
        contaId: a.contaId,
        adicionalId: a.id,
        de: a.estado,
        para: r.adicional.estado,
        avisos: r.avisos,
      })
    }
  }
  return mudancas
}

export interface CobrancaDevidaDoAdicional {
  contaId: IdConta
  adicionalId: string
}

/** Adicionais no cartão com a renovação (ou a nova tentativa) vencida. */
export async function cobrancasDevidasDosAdicionais(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<CobrancaDevidaDoAdicional[]> {
  const linhas = await entreContas(d1, 'cobrador: vendedores adicionais com cobrança vencida')
    .selecionarCampos(
      { contaId: adicionais.contaId, adicionalId: adicionais.id },
      adicionais,
      and(
        eq(adicionais.meio, 'cartao'),
        eq(adicionais.origem, 'paga'),
        inArray(adicionais.estado, ['ativo', 'em_tentativa']),
        isNull(adicionais.canceladoEm),
        isNotNull(adicionais.periodoAte),
        lte(adicionais.proximaCobrancaEm, agora),
      ) as SQL,
    )
    .limit(limite)
  return linhas
}

/** Conta e adicional donos de uma cobrança de adicional no provedor (aviso chega sem conta). */
export async function donoDoPagamentoDeAdicional(
  d1: D1Database,
  provedor: ProvedorDePagamento,
  idNoProvedor: string,
): Promise<{ contaId: IdConta; adicionalId: string } | null> {
  const [linha] = await entreContas(
    d1,
    'aviso de pagamento: achar o vendedor adicional pela cobrança',
  )
    .selecionarCampos(
      { contaId: pagamentosDeAdicionais.contaId, adicionalId: pagamentosDeAdicionais.adicionalId },
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.provedor, provedor),
        eq(pagamentosDeAdicionais.idNoProvedor, idNoProvedor),
      ) as SQL,
    )
    .limit(1)
  return linha ?? null
}

/** Conta e adicional donos de uma recorrência do Pix (vinculada ao adicional). */
export async function donoDaRecorrenciaDeAdicional(
  d1: D1Database,
  idRecorrencia: string,
): Promise<{ contaId: IdConta; adicionalId: string } | null> {
  const [linha] = await entreContas(
    d1,
    'aviso de pagamento: achar o vendedor adicional pela recorrência',
  )
    .selecionarCampos(
      { contaId: adicionais.contaId, adicionalId: adicionais.id },
      adicionais,
      and(eq(adicionais.provedor, 'woovi'), eq(adicionais.idNoProvedor, idRecorrencia)) as SQL,
    )
    .limit(1)
  return linha ?? null
}

/** Conta de um adicional pelo id (identificador `pj-closer-v-<id>-...` lido na própria Woovi). */
export async function contaDoAdicional(
  d1: D1Database,
  adicionalId: string,
): Promise<IdConta | null> {
  const [linha] = await entreContas(d1, 'aviso de pagamento: achar a conta do vendedor adicional')
    .selecionarCampos({ contaId: adicionais.contaId }, adicionais, eq(adicionais.id, adicionalId))
    .limit(1)
  return linha?.contaId ?? null
}

/** Cobranças de adicional no cartão sem resposta do provedor, para a conciliação. */
export async function cobrancasDeAdicionaisSemResposta(
  d1: D1Database,
  ate: Instante,
  limite = 50,
): Promise<PagamentoDeAdicional[]> {
  return entreContas(d1, 'cobrador do cartão: conciliar cobranças de adicionais sem resposta')
    .selecionar(
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.provedor, 'abacatepay'),
        eq(pagamentosDeAdicionais.estado, 'pendente'),
        lte(pagamentosDeAdicionais.criadoEm, ate),
      ) as SQL,
    )
    .orderBy(pagamentosDeAdicionais.criadoEm)
    .limit(limite)
}

/**
 * Contas com adicional pago ainda sem cancelamento cuja assinatura saiu do dia (vencida, encerrada
 * ou cancelada) ou sumiu (isenção removida apaga a assinatura): a cascata cancela os adicionais.
 */
export async function contasComAdicionaisSemAssinatura(
  d1: D1Database,
  limite = 100,
): Promise<IdConta[]> {
  const linhas = await entreContas(d1, 'cascata: adicionais de assinaturas fora do dia')
    .selecionarCampos(
      { contaId: adicionais.contaId },
      adicionais,
      and(
        eq(adicionais.origem, 'paga'),
        isNull(adicionais.canceladoEm),
        ne(adicionais.estado, 'encerrado'),
        sql`not exists (select 1 from ${contas} c where c.id = ${adicionais.contaId} and c.papel = 'fundador')`,
        sql`not exists (select 1 from ${assinaturas} s where s.conta_id = ${adicionais.contaId}
          and (s.meio = 'isenta' or (s.estado in ('ativa', 'em_tentativa') and s.cancelada_em is null)))`,
      ) as SQL,
    )
    .groupBy(adicionais.contaId)
    .limit(limite)
  return linhas.map((l) => l.contaId)
}

/**
 * Recorrências do Pix de adicionais que não cobram mais (cancelados ou encerrados) e que a rotina
 * ainda não marcou como encerradas na Woovi (`recorrencia_encerrada`), sem janela de data: a rotina
 * confere na Woovi, cancela a que ainda estiver viva e marca. É a rede de segurança de toda cascata
 * (cancelamento, vencimento, reembolso, isenção, compra expirada).
 */
export async function recorrenciasDeAdicionaisParaEncerrar(
  d1: D1Database,
  limite = 50,
): Promise<{ contaId: IdConta; adicionalId: string; idRecorrencia: string; nuncaPago: boolean }[]> {
  const linhas = await entreContas(d1, 'cobrança: recorrências do Pix de adicionais encerrados')
    .selecionarCampos(
      {
        contaId: adicionais.contaId,
        adicionalId: adicionais.id,
        idRecorrencia: adicionais.idNoProvedor,
        periodoAte: adicionais.periodoAte,
      },
      adicionais,
      and(
        eq(adicionais.meio, 'pix_automatico'),
        eq(adicionais.provedor, 'woovi'),
        isNotNull(adicionais.idNoProvedor),
        or(isNotNull(adicionais.canceladoEm), eq(adicionais.estado, 'encerrado')),
        sql`(${adicionais.recorrenciaEncerrada} is null
          or ${adicionais.recorrenciaEncerrada} <> ${adicionais.idNoProvedor})`,
      ) as SQL,
    )
    .orderBy(asc(adicionais.atualizadoEm))
    .limit(limite)
  return linhas.map((l) => ({
    contaId: l.contaId,
    adicionalId: l.adicionalId,
    idRecorrencia: l.idRecorrencia!,
    nuncaPago: l.periodoAte === null,
  }))
}

/**
 * A rede de segurança encerrou (ou achou encerrada) na Woovi a recorrência deste adicional: não
 * confere mais. Só vale se o vínculo ainda é essa recorrência.
 */
export async function marcarRecorrenciaEncerrada(
  d1: D1Database,
  contaId: IdConta,
  adicionalId: string,
  idRecorrencia: string,
): Promise<void> {
  await daConta(d1, contaId).atualizar(
    adicionais,
    { recorrenciaEncerrada: idRecorrencia },
    and(eq(adicionais.id, adicionalId), eq(adicionais.idNoProvedor, idRecorrencia)) as SQL,
  )
}

/** Compras pelo Pix ainda abertas, para conferir na Woovi a parcela paga sem aviso. */
export async function comprasDoPixAbertas(
  d1: D1Database,
  agora: Instante,
  limite = 50,
): Promise<{ contaId: IdConta; adicionalId: string; idRecorrencia: string }[]> {
  const linhas = await entreContas(d1, 'cobrança: compras de adicional pelo Pix esperando aviso')
    .selecionarCampos(
      {
        contaId: adicionais.contaId,
        adicionalId: adicionais.id,
        idRecorrencia: adicionais.idNoProvedor,
      },
      adicionais,
      and(
        eq(adicionais.estado, 'pendente'),
        eq(adicionais.meio, 'pix_automatico'),
        isNotNull(adicionais.idNoProvedor),
        lte(adicionais.criadoEm, agora - 5 * 60_000),
      ) as SQL,
    )
    .orderBy(desc(adicionais.criadoEm))
    .limit(limite)
  return linhas.map((l) => ({ ...l, idRecorrencia: l.idRecorrencia! }))
}

/** Pagamentos de adicionais por Pix recentes (para achar o Pix devolvido ou contestado). */
export async function pagamentosDoPixDeAdicionais(
  d1: D1Database,
  desde: Instante,
  limite = 60,
): Promise<PagamentoDeAdicional[]> {
  return entreContas(d1, 'aviso de pagamento: achar o Pix de adicional devolvido ou contestado')
    .selecionar(
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.provedor, 'woovi'),
        inArray(pagamentosDeAdicionais.estado, ['pago', 'reembolsado']),
        gt(pagamentosDeAdicionais.pagoEm, desde),
      ) as SQL,
    )
    .orderBy(desc(pagamentosDeAdicionais.pagoEm))
    .limit(limite)
}

/** As contas de teste ficam fora dos números do painel. */
const foraDeTeste = sql`not exists (select 1 from contas ct
  where ct.id = ${adicionais.contaId} and ct.teste = 1)`

/**
 * Adicionais pagantes que vão renovar e quanto somam por mês (entra no MRR). Vaga liberada pelo
 * fundador fica de fora (sem cobrança).
 */
export async function adicionaisPagantes(
  d1: D1Database,
): Promise<{ quantidade: number; mrrCentavos: number }> {
  const [linha] = await entreContas(
    d1,
    'painel: MRR dos vendedores adicionais, agregado',
  ).selecionarCampos(
    {
      quantidade: sql<number>`count(*)`,
      mrrCentavos: sql<number>`coalesce(sum(${adicionais.precoCentavos}), 0)`,
    },
    adicionais,
    and(
      eq(adicionais.origem, 'paga'),
      inArray(adicionais.estado, ['ativo', 'em_tentativa']),
      isNull(adicionais.canceladoEm),
      isNotNull(adicionais.periodoAte),
      foraDeTeste,
    ) as SQL,
  )
  return {
    quantidade: Number(linha?.quantidade ?? 0),
    mrrCentavos: Number(linha?.mrrCentavos ?? 0),
  }
}

/** Adicionais já pagos cancelados desde `desde` (fica à parte do churn, que é por conta). */
export async function adicionaisCanceladosDesde(d1: D1Database, desde: Instante): Promise<number> {
  return entreContas(d1, 'painel: adicionais cancelados no mês, agregado').contar(
    adicionais,
    and(
      eq(adicionais.origem, 'paga'),
      gt(adicionais.canceladoEm, desde - 1),
      isNotNull(adicionais.periodoAte),
      foraDeTeste,
    ) as SQL,
  )
}

/**
 * Receita desde `desde`: todos os pagamentos que entraram e não foram devolvidos, da assinatura e
 * dos vendedores adicionais. Contas de teste fora.
 */
export async function receitaDoPeriodo(d1: D1Database, desde: Instante): Promise<number> {
  const escopo = entreContas(d1, 'painel: receita do mês, agregada')
  const [daAssinatura, doAdicional] = await Promise.all([
    escopo.selecionarCampos(
      { total: sql<number>`coalesce(sum(${pagamentos.valorCentavos}), 0)` },
      pagamentos,
      and(
        eq(pagamentos.estado, 'pago'),
        gt(pagamentos.pagoEm, desde - 1),
        sql`not exists (select 1 from contas ct where ct.id = ${pagamentos.contaId} and ct.teste = 1)`,
      ) as SQL,
    ),
    escopo.selecionarCampos(
      { total: sql<number>`coalesce(sum(${pagamentosDeAdicionais.valorCentavos}), 0)` },
      pagamentosDeAdicionais,
      and(
        eq(pagamentosDeAdicionais.estado, 'pago'),
        gt(pagamentosDeAdicionais.pagoEm, desde - 1),
        sql`not exists (select 1 from contas ct where ct.id = ${pagamentosDeAdicionais.contaId} and ct.teste = 1)`,
      ) as SQL,
    ),
  ])
  return Number(daAssinatura[0]?.total ?? 0) + Number(doAdicional[0]?.total ?? 0)
}
