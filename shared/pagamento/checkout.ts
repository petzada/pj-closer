// Checkout da fase A (RF7, RF50, RF52): implementação da interface E9 → E2 (`Checkout`, em
// `shared/contratos/checkout.ts`). O último quadro do onboarding inicia o pagamento do plano
// escolhido; a confirmação do provedor (aviso da AbacatePay ou da Woovi) chama
// `confirmarPagamentoDoCheckout`, e o pagamento confirmado libera o primeiro envio.
//
// O valor sai sempre da tabela (`mensalidadeDoPedido`, `shared/assinatura/planos-da-fase-a.ts`):
// da tela vêm só o plano, o meio e os extras, conferidos por `lerPedidoDeCheckout`.
//
// Cartão (AbacatePay): `iniciar` só registra o pagamento com o valor; a tela tokeniza o cartão com
// a chave pública e confirma pelo `pagamentoId`. Pix (Woovi): `iniciar` já abre o mandato do Pix
// Automático e devolve o copia e cola.
//
// Mandatos do Pix: cada `iniciar` no Pix cria um mandato mensal na Woovi, que cobraria todo mês se
// ficasse vivo. Quais cancelar é derivado do estado (`mandatosParaCancelar`): todo mandato ainda
// não cancelado (`mandatoCanceladoEm` nulo) que não é o do pagamento pago nem o do aberto no prazo
// (com folga de um dia depois de vencer). `cancelarMandatosPendentes` relê cada pagamento, consulta
// o mandato no provedor e só então cancela e marca; roda depois de iniciar, de confirmar e de
// recusar (também no aviso repetido) e numa rotina de conciliação. Uma falha fica para a próxima
// vez: nada se perde. O mandato já autorizado pela pessoa não é cancelado (a confirmação decide),
// salvo o que já não cobre nada (`paga_em_dobro`, `valor_divergente`, `descartada`).
//
// Risco aceito: o mandato criado na Woovi sem chegar ao registro (a Woovi responde sem copia e
// cola, ou o pedido cai por tempo depois de criar) não é visto aqui. Ele nunca foi mostrado à
// pessoa, então não é autorizado; vence na Woovi sem cobrar.
//
// Onde os pagamentos ficam (`RegistroDoCheckout`) é uma porta: a gravação no D1 é da issue serial
// #104 (planos da fase A nas assinaturas). Até lá, os testes usam o registro em memória
// (`./testes/checkout-simulado.ts`).
import {
  lerPedidoDeCheckout,
  mensalidadeDoPedido,
  TABELA_DOS_PLANOS,
} from '../assinatura/planos-da-fase-a'
import type {
  Checkout,
  InicioDoCheckout,
  PedidoDeCheckout,
  SituacaoDoCheckout,
} from '../contratos/checkout'
import type { IdConta } from '../contratos/conta'
import { DIA_MS, type Instante } from '../contratos/tempo'

/**
 * Estados de um pagamento do checkout:
 * - `aguardando`: aberto, esperando o provedor;
 * - `cobrando`: só no cartão, a cobrança foi enviada à AbacatePay e a resposta ainda não chegou
 *   (trava contra dois cliques: um só cobra). A resposta ou o aviso decidem;
 * - `paga`: confirmado pelo provedor. No máximo um por conta;
 * - `recusada`: o provedor recusou (cartão negado, Pix expirado);
 * - `valor_divergente`: o provedor confirmou outro valor. Não cobre nada: o fundador confere e
 *   devolve;
 * - `substituida`: a pessoa mudou o pedido (outro plano, meio ou extras) ou o Pix venceu antes de
 *   pagar;
 * - `paga_em_dobro`: confirmado depois de outro já pago (um Pix antigo pago depois do novo). Não
 *   cobre nada: o fundador devolve (devolução manual);
 * - `descartada`: o Pix aberto por um clique que perdeu a gravação para outro (dois cliques, ou a
 *   confirmação chegando no meio). Fica registrado só para o mandato dele ser cancelado.
 */
export const ESTADOS_DO_PAGAMENTO_DO_CHECKOUT = [
  'aguardando',
  'cobrando',
  'paga',
  'recusada',
  'valor_divergente',
  'substituida',
  'paga_em_dobro',
  'descartada',
] as const
export type EstadoDoPagamentoDoCheckout = (typeof ESTADOS_DO_PAGAMENTO_DO_CHECKOUT)[number]

export interface MandatoDoPix {
  /** A recorrência no provedor (o `globalID` da Woovi). */
  idNoProvedor: string
  copiaECola: string
  /** Até quando a pessoa pode autorizar. */
  expiraEm: Instante
  /** Quando o mandato foi cancelado no provedor. `null` enquanto pode cobrar. */
  mandatoCanceladoEm: Instante | null
}

export interface PagamentoDoCheckout {
  id: string
  pedido: PedidoDeCheckout
  /** A mensalidade do pedido na hora em que foi aberto, em centavos. */
  valorCentavos: number
  estado: EstadoDoPagamentoDoCheckout
  criadoEm: Instante
  /** Só no Pix: o mandato do Pix Automático. */
  pix: MandatoDoPix | null
  /**
   * Só no cartão: a cobrança na AbacatePay (`card_...`), gravada quando a resposta chega. A
   * renovação (E9.2) tira dela o token permanente do cartão (`obterCobranca`).
   */
  cobrancaNoCartao: string | null
}

/**
 * Onde o checkout guarda os pagamentos de uma conta. A implementação nasce presa à conta. Os
 * `descartada` não contam como "o mais novo" em nada daqui.
 *
 * Para a implementação no D1 (issue serial #104):
 * - a ordem de `listar` e o "mais novo" de `abrir` vêm de uma sequência própria da conta (inteiro
 *   crescente gravado na inserção), não só de `criadoEm`: dois cliques no mesmo milissegundo
 *   empatam no relógio;
 * - "no máximo um `paga` por conta" é um índice único parcial (`conta_id` onde `estado = 'paga'`),
 *   que faz `trocarEstado(..., 'paga')` e `abrir` falharem por construção, sem depender de leitura;
 * - `mandatoCanceladoEm` é coluna anulável; `abrir` e `trocarEstado` são escritas condicionais
 *   (trava otimista), numa transação só (`batch`).
 */
export interface RegistroDoCheckout {
  /** Os pagamentos da conta, do mais antigo ao mais novo. */
  listar(): Promise<PagamentoDoCheckout[]>
  /**
   * Grava `novo` como o pagamento mais novo da conta, de uma vez, só se nenhum pagamento da conta
   * estiver `paga` e o mais novo (sem os `descartada`) ainda for `anteriorId` (`null`: a conta não
   * tinha nenhum). Na mesma escrita, o anterior passa a `substituida` só se ainda estiver
   * `aguardando` (um pago ou recusado fica como está). Devolve `false`, sem gravar, se não puder.
   */
  abrir(novo: PagamentoDoCheckout, anteriorId: string | null): Promise<boolean>
  /** Grava o pagamento de um clique que perdeu a gravação, em `descartada`. Idempotente pelo id. */
  descartar(pagamento: PagamentoDoCheckout): Promise<void>
  /**
   * Troca o estado só se ainda for `de` (trava otimista). Para `paga`, só troca se nenhum outro
   * pagamento da conta estiver `paga`. Devolve se trocou.
   */
  trocarEstado(
    id: string,
    de: EstadoDoPagamentoDoCheckout,
    para: EstadoDoPagamentoDoCheckout,
  ): Promise<boolean>
  /** Marca o mandato do pagamento como cancelado em `em`, se ainda não estava. */
  marcarMandatoCancelado(id: string, em: Instante): Promise<void>
  /** Grava a cobrança do cartão do pagamento, se ainda não tinha. Idempotente. */
  registrarCobrancaNoCartao(id: string, idNoProvedor: string): Promise<void>
}

/** O Pix (Woovi). Implementação real: `cobrancaNoPixDaWoovi` (`./checkout-woovi.ts`). */
export interface CobrancaNoPix {
  /**
   * Abre o mandato mensal do Pix Automático. `identificador` é o `pagamentoId`: liga a recorrência
   * ao pagamento.
   */
  abrir(entrada: {
    contaId: IdConta
    identificador: string
    valorCentavos: number
    descricao: string
  }): Promise<Omit<MandatoDoPix, 'mandatoCanceladoEm'>>
  /**
   * Como está o mandato no provedor. `vivo`: ainda pode ser autorizado ou cobrar. `autorizado`: a
   * pessoa já autorizou (a primeira parcela foi paga ou está sendo).
   */
  consultar(idNoProvedor: string): Promise<{ vivo: boolean; autorizado: boolean }>
  /**
   * Cancela o mandato. Só volta sem erro quando o provedor confirma que ele não está mais vivo
   * (o já encerrado conta como feito); qualquer recusa lança.
   */
  cancelar(idNoProvedor: string): Promise<void>
}

/**
 * Porta entre contas da conciliação (a rotina do motor que repassa os mandatos pendentes de todas
 * as contas). A implementação no D1 é da #104, por `entreContas`, com índice em
 * `mandato_cancelado_em` nulo: devolve as contas com algum pagamento no Pix com o mandato ainda não
 * cancelado e que não seja o pago vigente (`estado <> 'paga'`). Sem esse filtro, toda conta paga
 * no Pix voltaria em toda rodada.
 */
export interface MandatosPendentesEntreContas {
  contasComMandatoVivo(): Promise<IdConta[]>
}

/** O que confirmar, recusar e conciliar precisam. */
export interface DependenciasDosMandatos {
  registro: RegistroDoCheckout
  pix: CobrancaNoPix
  agora: () => Instante
}

export interface DependenciasDoCheckout extends DependenciasDosMandatos {
  contaId: IdConta
  novoId?: () => string
}

/** O pedido não passou em `lerPedidoDeCheckout`. Nada foi aberto nem cobrado. */
export class PedidoDeCheckoutInvalido extends Error {
  constructor(mensagem: string) {
    super(mensagem)
    this.name = 'PedidoDeCheckoutInvalido'
  }
}

/** Escritas que perdem para outra ao mesmo tempo (dois cliques) leem de novo até este limite. */
const TENTATIVAS_DE_GRAVACAO = 3

function mesmoPedido(a: PedidoDeCheckout, b: PedidoDeCheckout): boolean {
  return (
    a.plano === b.plano &&
    a.meio === b.meio &&
    a.agentesAdicionais === b.agentesAdicionais &&
    a.pacotesDeEmpresasExtras === b.pacotesDeEmpresasExtras
  )
}

function inicioDe(p: PagamentoDoCheckout): InicioDoCheckout {
  return p.pix
    ? {
        tipo: 'pix',
        pagamentoId: p.id,
        valorCentavos: p.valorCentavos,
        copiaECola: p.pix.copiaECola,
        expiraEm: p.pix.expiraEm,
      }
    : { tipo: 'cartao', pagamentoId: p.id, valorCentavos: p.valorCentavos }
}

/** Os pagamentos que contam como pedido da pessoa (sem os `descartada`), na ordem. */
function semDescartados(pagamentos: PagamentoDoCheckout[]): PagamentoDoCheckout[] {
  return pagamentos.filter((p) => p.estado !== 'descartada')
}

/**
 * Texto da cobrança que a pessoa vê no banco. Curto: no Pix Automático é o contrato do mandato, de
 * até 29 caracteres (`comentarioDoContrato`).
 */
export function descricaoDaCobranca(pedido: PedidoDeCheckout): string {
  return `PJ Closer plano ${TABELA_DOS_PLANOS[pedido.plano].nome}`
}

/**
 * A situação a partir dos pagamentos da conta: um pago vale sobre qualquer outro. O valor
 * divergente é tratado como recusa: a pessoa tenta de novo.
 */
export function situacaoDosPagamentos(pagamentos: PagamentoDoCheckout[]): SituacaoDoCheckout {
  if (pagamentos.some((p) => p.estado === 'paga')) return 'paga'
  const ultimo = semDescartados(pagamentos).at(-1)
  if (!ultimo) return 'sem_pedido'
  return ultimo.estado === 'recusada' || ultimo.estado === 'valor_divergente'
    ? 'recusada'
    : 'aguardando'
}

/**
 * Folga do Pix aberto e vencido antes de o mandato dele entrar na lista: a Woovi ainda aceita a
 * autorização depois da nossa validade, e a confirmação pode estar a caminho.
 */
export const FOLGA_DO_PIX_VENCIDO_MS = DIA_MS

/**
 * Mandato autorizado e ainda sem confirmação depois disto (contado da abertura do pagamento): a
 * conciliação devolve em `alertas` para o tratador avisar o fundador (o aviso da Woovi pode ter se
 * perdido, e o mandato não é cancelado sozinho).
 */
export const PRAZO_DA_CONFIRMACAO_DO_AUTORIZADO_MS = 2 * DIA_MS

/**
 * Estados cujo mandato é cancelado mesmo já autorizado: o pagamento não cobre nada (o fundador
 * devolve) e o mandato cobraria de novo todo mês. Nos demais, o autorizado fica para a confirmação.
 */
const CANCELA_MESMO_AUTORIZADO: readonly EstadoDoPagamentoDoCheckout[] = [
  'paga_em_dobro',
  'valor_divergente',
  'descartada',
]

/**
 * Os mandatos do Pix que ainda podem cobrar e não devem: todos os não cancelados, menos o do
 * pagamento pago e o do pagamento aberto ainda no prazo (quando nenhum foi pago; o vencido ganha
 * `FOLGA_DO_PIX_VENCIDO_MS`). Pura, derivada só do estado: substituído, recusado, valor divergente,
 * pago em dobro, descartado, aberto vencido e aberto quando outro já foi pago.
 */
export function mandatosParaCancelar(
  pagamentos: PagamentoDoCheckout[],
  agora: Instante,
): PagamentoDoCheckout[] {
  const algumPago = pagamentos.some((p) => p.estado === 'paga')
  return pagamentos.filter((p) => {
    if (!p.pix || p.pix.mandatoCanceladoEm !== null) return false
    if (p.estado === 'paga') return false
    if (p.estado === 'aguardando') {
      return algumPago || p.pix.expiraEm + FOLGA_DO_PIX_VENCIDO_MS <= agora
    }
    return true
  })
}

export interface ResultadoDaConciliacao {
  /** Pagamentos cujo mandato foi cancelado agora (ou que o provedor já tinha encerrado). */
  cancelados: string[]
  /** Pagamentos cujo cancelamento falhou: ficam para a próxima vez. */
  falharam: string[]
  /** Mandatos já autorizados pela pessoa: ficam para a confirmação decidir. */
  autorizados: string[]
  /**
   * Dos `autorizados`, os que passaram de `PRAZO_DA_CONFIRMACAO_DO_AUTORIZADO_MS` sem confirmação:
   * quem chama avisa o fundador.
   */
  alertas: string[]
}

/**
 * Cancela no provedor os mandatos de `mandatosParaCancelar` e marca cada um. Antes de cada um,
 * relê o pagamento (pode ter virado pago) e consulta o mandato no provedor: o já autorizado não é
 * cancelado, salvo nos estados que não cobrem nada. Só marca quando o provedor confirma que o
 * mandato não está vivo. Não lança: uma falha fica para a próxima chamada.
 */
export async function cancelarMandatosPendentes(
  deps: DependenciasDosMandatos,
): Promise<ResultadoDaConciliacao> {
  const { registro, pix, agora } = deps
  const resultado: ResultadoDaConciliacao = {
    cancelados: [],
    falharam: [],
    autorizados: [],
    alertas: [],
  }
  const candidatos = mandatosParaCancelar(await registro.listar(), agora()).map((p) => p.id)
  for (const id of candidatos) {
    try {
      const pagamento = mandatosParaCancelar(await registro.listar(), agora()).find(
        (p) => p.id === id,
      )
      if (!pagamento?.pix) continue
      const mandato = await pix.consultar(pagamento.pix.idNoProvedor)
      if (mandato.vivo) {
        if (mandato.autorizado && !CANCELA_MESMO_AUTORIZADO.includes(pagamento.estado)) {
          resultado.autorizados.push(id)
          if (agora() - pagamento.criadoEm > PRAZO_DA_CONFIRMACAO_DO_AUTORIZADO_MS) {
            resultado.alertas.push(id)
          }
          continue
        }
        await pix.cancelar(pagamento.pix.idNoProvedor)
      }
      await registro.marcarMandatoCancelado(id, agora())
      resultado.cancelados.push(id)
    } catch (erro) {
      console.error('Não foi possível cancelar o mandato do Pix do checkout', {
        pagamentoId: id,
        erro: erro instanceof Error ? erro.message : String(erro),
      })
      resultado.falharam.push(id)
    }
  }
  return resultado
}

/** Roda `acao` e, dando certo ou não, tenta cancelar os mandatos pendentes da conta. */
async function eDepoisCancelar<T>(deps: DependenciasDosMandatos, acao: () => Promise<T>) {
  try {
    return await acao()
  } finally {
    await cancelarMandatosPendentes(deps)
  }
}

export function criarCheckout(deps: DependenciasDoCheckout): Checkout {
  const { contaId, registro, pix, agora } = deps
  const novoId = deps.novoId ?? (() => crypto.randomUUID())

  async function iniciar(pedido: PedidoDeCheckout): Promise<InicioDoCheckout> {
    const valorCentavos = mensalidadeDoPedido(pedido).totalCentavos
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const pagamentos = await registro.listar()
      if (pagamentos.some((p) => p.estado === 'paga')) return { tipo: 'ja_paga' }
      const ultimo = semDescartados(pagamentos).at(-1) ?? null
      const instante = agora()
      // O mesmo pedido com o pagamento aberto (e o Pix ainda no prazo) devolve o mesmo
      // pagamento: dois cliques não cobram duas vezes.
      if (
        (ultimo?.estado === 'aguardando' || ultimo?.estado === 'cobrando') &&
        mesmoPedido(ultimo.pedido, pedido) &&
        ultimo.valorCentavos === valorCentavos &&
        (ultimo.pix === null || ultimo.pix.expiraEm > instante)
      ) {
        return inicioDe(ultimo)
      }
      const id = novoId()
      const mandato =
        pedido.meio === 'pix'
          ? await pix.abrir({
              contaId,
              identificador: id,
              valorCentavos,
              descricao: descricaoDaCobranca(pedido),
            })
          : null
      const novo: PagamentoDoCheckout = {
        id,
        pedido,
        valorCentavos,
        estado: 'aguardando',
        criadoEm: instante,
        pix: mandato ? { ...mandato, mandatoCanceladoEm: null } : null,
        cobrancaNoCartao: null,
      }
      if (await registro.abrir(novo, ultimo?.id ?? null)) return inicioDe(novo)
      // Outro clique (ou a confirmação) passou na frente: o mandato aberto aqui fica registrado
      // como descartado, para ser cancelado mesmo se a primeira tentativa falhar.
      if (novo.pix) await registro.descartar(novo)
    }
    throw new Error('Não foi possível abrir o pagamento; tente de novo.')
  }

  return {
    async iniciar(pedidoDaTela) {
      const leitura = lerPedidoDeCheckout(pedidoDaTela)
      if (!leitura.ok) throw new PedidoDeCheckoutInvalido(leitura.erro)
      return eDepoisCancelar(deps, () => iniciar(leitura.pedido))
    },

    async situacao() {
      return situacaoDosPagamentos(await registro.listar())
    },
  }
}

export type ResultadoDaConfirmacao =
  /** O pagamento cobre a assinatura: libera o primeiro envio. */
  | { resultado: 'paga'; pagamento: PagamentoDoCheckout }
  /**
   * Pago, mas o mandato dele já tinha sido cancelado: libera o primeiro envio do mesmo jeito,
   * mas as próximas mensalidades não serão cobradas. Quem trata o aviso avisa o fundador e reabre
   * a cobrança.
   */
  | { resultado: 'paga_sem_mandato'; pagamento: PagamentoDoCheckout }
  /** Pagamento de um mandato descartado (nunca mostrado): não cobre nada, o fundador devolve. */
  | { resultado: 'descartada' }
  /** Aviso repetido: já estava aplicado. Nada muda. */
  | { resultado: 'ja_aplicada' }
  /** Outro pagamento da conta já estava pago: este não cobre nada e o fundador devolve. */
  | { resultado: 'paga_em_dobro'; pagamento: PagamentoDoCheckout }
  /** O provedor confirmou outro valor: nada é liberado, o fundador confere e devolve. */
  | { resultado: 'valor_divergente'; esperadoCentavos: number; pagoCentavos: number }
  /** Nenhum pagamento da conta com este id. */
  | { resultado: 'desconhecido' }

/**
 * Aplica a confirmação do provedor. Aguenta repetição (o aviso chega "pelo menos uma vez"): o
 * segundo aviso do mesmo pagamento devolve `ja_aplicada`. Vale também para um pagamento
 * `substituida` ou `recusada` (o Pix antigo pago depois): se nenhum outro foi pago, ele cobre a
 * assinatura com o pedido dele; se outro já foi, fica `paga_em_dobro`. Em todos os casos, depois
 * tenta cancelar os mandatos pendentes da conta.
 */
export async function confirmarPagamentoDoCheckout(
  deps: DependenciasDosMandatos,
  pagamentoId: string,
  valorPagoCentavos: number,
): Promise<ResultadoDaConfirmacao> {
  const { registro } = deps
  return eDepoisCancelar(deps, async () => {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const pagamentos = await registro.listar()
      const pagamento = pagamentos.find((p) => p.id === pagamentoId)
      if (!pagamento) return { resultado: 'desconhecido' } as const
      if (pagamento.estado === 'paga' || pagamento.estado === 'paga_em_dobro') {
        return { resultado: 'ja_aplicada' } as const
      }
      const divergente = {
        resultado: 'valor_divergente',
        esperadoCentavos: pagamento.valorCentavos,
        pagoCentavos: valorPagoCentavos,
      } as const
      if (pagamento.estado === 'valor_divergente') return divergente
      if (pagamento.estado === 'descartada') return { resultado: 'descartada' } as const
      const outroPago = pagamentos.some((p) => p.id !== pagamentoId && p.estado === 'paga')
      const para: EstadoDoPagamentoDoCheckout =
        valorPagoCentavos !== pagamento.valorCentavos
          ? 'valor_divergente'
          : outroPago
            ? 'paga_em_dobro'
            : 'paga'
      if (await registro.trocarEstado(pagamentoId, pagamento.estado, para)) {
        const gravado: PagamentoDoCheckout = { ...pagamento, estado: para }
        if (para === 'valor_divergente') return divergente
        if (para === 'paga_em_dobro') {
          return { resultado: 'paga_em_dobro', pagamento: gravado } as const
        }
        // Relê: a conciliação pode ter cancelado o mandato entre a leitura e a troca.
        const relido = (await registro.listar()).find((p) => p.id === pagamentoId) ?? gravado
        return relido.pix?.mandatoCanceladoEm != null
          ? ({ resultado: 'paga_sem_mandato', pagamento: relido } as const)
          : ({ resultado: 'paga', pagamento: relido } as const)
      }
      // Outra escrita passou na frente (aviso repetido ao mesmo tempo, ou outro pagamento pago):
      // lê de novo.
    }
    throw new Error('Não foi possível aplicar a confirmação; o aviso será tentado de novo.')
  })
}

export type ResultadoDaRecusa = 'recusada' | 'ja_aplicada' | 'ignorada' | 'desconhecido'

/**
 * Aplica a recusa do provedor (cartão negado, Pix expirado). Só o pagamento em `aguardando` (ou
 * `cobrando`, no cartão) passa a `recusada`; um pago não volta atrás e um substituído fica como está. Aguenta repetição. Depois
 * tenta cancelar os mandatos pendentes (o do recusado entra: o provedor pode mantê-lo ativo).
 */
export async function recusarPagamentoDoCheckout(
  deps: DependenciasDosMandatos,
  pagamentoId: string,
): Promise<ResultadoDaRecusa> {
  const { registro } = deps
  return eDepoisCancelar(deps, async () => {
    for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
      const pagamento = (await registro.listar()).find((p) => p.id === pagamentoId)
      if (!pagamento) return 'desconhecido'
      if (pagamento.estado === 'recusada') return 'ja_aplicada'
      if (pagamento.estado !== 'aguardando' && pagamento.estado !== 'cobrando') return 'ignorada'
      if (await registro.trocarEstado(pagamentoId, pagamento.estado, 'recusada')) return 'recusada'
    }
    throw new Error('Não foi possível aplicar a recusa; o aviso será tentado de novo.')
  })
}
