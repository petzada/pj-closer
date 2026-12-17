// Checkout da fase A (RF7, RF50, RF52): implementação da interface E9 → E2 (`Checkout`, em
// `shared/contratos/checkout.ts`). O último quadro do onboarding inicia o pagamento do plano
// escolhido; a confirmação do provedor (aviso da AbacatePay ou da Woovi) chama
// `confirmarPagamentoDoCheckout`, e o pagamento confirmado libera o primeiro envio.
//
// O valor sai sempre da tabela (`mensalidadeDoPedido`, `shared/assinatura/planos-da-fase-a.ts`):
// da tela vêm só o plano, o meio e os extras, conferidos por `lerPedidoDeCheckout`.
//
// Cartão (AbacatePay): `iniciar` só registra o pagamento com o valor; a tela tokeniza o cartão com
// a chave pública e confirma pelo `pagamentoId`. Pix (Woovi): `iniciar` já abre a cobrança e
// devolve o copia e cola.
//
// Onde os pagamentos ficam (`RegistroDoCheckout`) é uma porta: a gravação no D1 depende de trocar
// os planos herdados pelos da fase A nas assinaturas (contratos, esquema e repositórios), uma issue
// serial. Até lá, os testes usam o registro em memória (`./testes/checkout-simulado.ts`).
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
import type { Instante } from '../contratos/tempo'

/**
 * Estados de um pagamento do checkout:
 * - `aguardando`: aberto, esperando o provedor;
 * - `paga`: confirmado pelo provedor. No máximo um por conta;
 * - `recusada`: o provedor recusou (cartão negado, Pix expirado);
 * - `substituida`: a pessoa mudou o pedido (outro plano, meio ou extras) antes de pagar;
 * - `paga_em_dobro`: confirmado depois de outro já pago (um Pix antigo pago depois do novo). Não
 *   cobre nada: o fundador devolve (devolução manual).
 */
export const ESTADOS_DO_PAGAMENTO_DO_CHECKOUT = [
  'aguardando',
  'paga',
  'recusada',
  'substituida',
  'paga_em_dobro',
] as const
export type EstadoDoPagamentoDoCheckout = (typeof ESTADOS_DO_PAGAMENTO_DO_CHECKOUT)[number]

export interface PagamentoDoCheckout {
  id: string
  pedido: PedidoDeCheckout
  /** A mensalidade do pedido na hora em que foi aberto, em centavos. */
  valorCentavos: number
  estado: EstadoDoPagamentoDoCheckout
  criadoEm: Instante
  /**
   * Só no Pix: o que a tela mostra, até quando vale e a recorrência (mandato do Pix Automático) no
   * provedor, que é cancelada quando o pagamento deixa de valer.
   */
  pix: CobrancaAberta | null
}

/** Onde o checkout guarda os pagamentos de uma conta. A implementação nasce presa à conta. */
export interface RegistroDoCheckout {
  /** Os pagamentos da conta, do mais antigo ao mais novo. */
  listar(): Promise<PagamentoDoCheckout[]>
  /**
   * Grava `novo` como o pagamento mais novo da conta, só se o mais novo ainda for `anteriorId`
   * (`null`: a conta não tinha nenhum). Na mesma escrita, o anterior em `aguardando` passa a
   * `substituida`. Devolve `false`, sem gravar, se outro pedido passou na frente.
   */
  abrir(novo: PagamentoDoCheckout, anteriorId: string | null): Promise<boolean>
  /**
   * Troca o estado só se ainda for `de` (trava otimista). Para `paga`, só troca se nenhum outro
   * pagamento da conta estiver `paga`. Devolve se trocou.
   */
  trocarEstado(
    id: string,
    de: EstadoDoPagamentoDoCheckout,
    para: EstadoDoPagamentoDoCheckout,
  ): Promise<boolean>
}

export interface CobrancaAberta {
  /** A recorrência no provedor (o `globalID` da Woovi). */
  idNoProvedor: string
  copiaECola: string
  expiraEm: Instante
}

/** A cobrança no Pix (Woovi). Implementação real: `cobrancaNoPixDaWoovi` (`./checkout-woovi.ts`). */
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
  }): Promise<CobrancaAberta>
  /**
   * Cancela a recorrência que não vai mais ser usada, para ela não cobrar todo mês. Idempotente: a
   * já encerrada conta como feito.
   */
  cancelar(idNoProvedor: string): Promise<void>
}

export interface DependenciasDoCheckout {
  contaId: IdConta
  registro: RegistroDoCheckout
  pix: CobrancaNoPix
  agora: () => Instante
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

/**
 * Texto da cobrança que a pessoa vê no banco. Curto: no Pix Automático é o contrato do mandato, de
 * até 29 caracteres (`comentarioDoContrato`).
 */
export function descricaoDaCobranca(pedido: PedidoDeCheckout): string {
  return `PJ Closer plano ${TABELA_DOS_PLANOS[pedido.plano].nome}`
}

/** A situação a partir dos pagamentos da conta: um pago vale sobre qualquer outro. */
export function situacaoDosPagamentos(pagamentos: PagamentoDoCheckout[]): SituacaoDoCheckout {
  if (pagamentos.some((p) => p.estado === 'paga')) return 'paga'
  const ultimo = pagamentos.at(-1)
  if (!ultimo) return 'sem_pedido'
  return ultimo.estado === 'recusada' ? 'recusada' : 'aguardando'
}

export function criarCheckout(deps: DependenciasDoCheckout): Checkout {
  const { contaId, registro, pix, agora } = deps
  const novoId = deps.novoId ?? (() => crypto.randomUUID())

  return {
    async iniciar(pedidoDaTela) {
      const leitura = lerPedidoDeCheckout(pedidoDaTela)
      if (!leitura.ok) throw new PedidoDeCheckoutInvalido(leitura.erro)
      const pedido = leitura.pedido
      const valorCentavos = mensalidadeDoPedido(pedido).totalCentavos

      for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
        const pagamentos = await registro.listar()
        if (pagamentos.some((p) => p.estado === 'paga')) return { tipo: 'ja_paga' }
        const ultimo = pagamentos.at(-1) ?? null
        const instante = agora()
        // O mesmo pedido com o pagamento aberto (e o Pix ainda no prazo) devolve o mesmo
        // pagamento: dois cliques não cobram duas vezes.
        if (
          ultimo?.estado === 'aguardando' &&
          mesmoPedido(ultimo.pedido, pedido) &&
          ultimo.valorCentavos === valorCentavos &&
          (ultimo.pix === null || ultimo.pix.expiraEm > instante)
        ) {
          return inicioDe(ultimo)
        }
        const id = novoId()
        // O Pix abre antes de gravar. Se outro pedido passar na frente (dois cliques), o mandato
        // fica sem pagamento no registro e é cancelado na hora.
        const cobranca =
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
          pix: cobranca,
        }
        if (await registro.abrir(novo, ultimo?.id ?? null)) {
          // O anterior aberto passou a `substituida` (pedido trocado ou Pix vencido): o mandato
          // dele sai do provedor, senão cobraria todo mês. Se o cancelamento falhar, o erro sobe
          // (fica no log) e o pagamento novo já está gravado; o mandato antigo, se for pago assim
          // mesmo, volta na confirmação em `recorrenciasParaCancelar`.
          if (ultimo?.estado === 'aguardando' && ultimo.pix) {
            await pix.cancelar(ultimo.pix.idNoProvedor)
          }
          return inicioDe(novo)
        }
        if (cobranca) await pix.cancelar(cobranca.idNoProvedor)
      }
      throw new Error('Não foi possível abrir o pagamento; tente de novo.')
    },

    async situacao() {
      return situacaoDosPagamentos(await registro.listar())
    },
  }
}

export type ResultadoDaConfirmacao =
  /**
   * O pagamento cobre a assinatura: libera o primeiro envio. `recorrenciasParaCancelar`: os
   * mandatos dos outros pagamentos ainda abertos (o Pix antigo pago antes do novo), que quem trata
   * o aviso cancela no provedor.
   */
  | { resultado: 'paga'; pagamento: PagamentoDoCheckout; recorrenciasParaCancelar: string[] }
  /** Aviso repetido: já estava aplicado. Nada muda. */
  | { resultado: 'ja_aplicada' }
  /**
   * Outro pagamento da conta já estava pago: este não cobre nada e o fundador devolve. Quem trata
   * o aviso cancela o mandato dele (`recorrenciasParaCancelar`), senão cobraria todo mês.
   */
  | {
      resultado: 'paga_em_dobro'
      pagamento: PagamentoDoCheckout
      recorrenciasParaCancelar: string[]
    }
  /** O provedor confirmou outro valor: nada é liberado, o fundador confere. */
  | { resultado: 'valor_divergente'; esperadoCentavos: number; pagoCentavos: number }
  /** Nenhum pagamento da conta com este id. */
  | { resultado: 'desconhecido' }

/**
 * Aplica a confirmação do provedor. Aguenta repetição (o aviso chega "pelo menos uma vez"): o
 * segundo aviso do mesmo pagamento devolve `ja_aplicada`. Vale também para um pagamento
 * `substituida` ou `recusada` (o Pix antigo pago depois): se nenhum outro foi pago, ele cobre a
 * assinatura com o pedido dele; se outro já foi, fica `paga_em_dobro`.
 */
export async function confirmarPagamentoDoCheckout(
  registro: RegistroDoCheckout,
  pagamentoId: string,
  valorPagoCentavos: number,
): Promise<ResultadoDaConfirmacao> {
  for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
    const pagamentos = await registro.listar()
    const pagamento = pagamentos.find((p) => p.id === pagamentoId)
    if (!pagamento) return { resultado: 'desconhecido' }
    if (pagamento.estado === 'paga' || pagamento.estado === 'paga_em_dobro') {
      return { resultado: 'ja_aplicada' }
    }
    if (valorPagoCentavos !== pagamento.valorCentavos) {
      return {
        resultado: 'valor_divergente',
        esperadoCentavos: pagamento.valorCentavos,
        pagoCentavos: valorPagoCentavos,
      }
    }
    const outroPago = pagamentos.some((p) => p.id !== pagamentoId && p.estado === 'paga')
    const para = outroPago ? 'paga_em_dobro' : 'paga'
    if (await registro.trocarEstado(pagamentoId, pagamento.estado, para)) {
      const gravado = { ...pagamento, estado: para } satisfies PagamentoDoCheckout
      if (outroPago) {
        return {
          resultado: 'paga_em_dobro',
          pagamento: gravado,
          recorrenciasParaCancelar: gravado.pix ? [gravado.pix.idNoProvedor] : [],
        }
      }
      return {
        resultado: 'paga',
        pagamento: gravado,
        recorrenciasParaCancelar: pagamentos.flatMap((p) =>
          p.id !== pagamentoId && p.estado === 'aguardando' && p.pix ? [p.pix.idNoProvedor] : [],
        ),
      }
    }
    // Outra escrita passou na frente (aviso repetido ao mesmo tempo, ou outro pagamento pago):
    // lê de novo.
  }
  throw new Error('Não foi possível aplicar a confirmação; o aviso será tentado de novo.')
}

export type ResultadoDaRecusa = 'recusada' | 'ja_aplicada' | 'ignorada' | 'desconhecido'

/**
 * Aplica a recusa do provedor (cartão negado, Pix expirado). Só o pagamento em `aguardando` passa a
 * `recusada`; um pago não volta atrás e um substituído fica como está. Aguenta repetição.
 */
export async function recusarPagamentoDoCheckout(
  registro: RegistroDoCheckout,
  pagamentoId: string,
): Promise<ResultadoDaRecusa> {
  for (let tentativa = 0; tentativa < TENTATIVAS_DE_GRAVACAO; tentativa++) {
    const pagamento = (await registro.listar()).find((p) => p.id === pagamentoId)
    if (!pagamento) return 'desconhecido'
    if (pagamento.estado === 'recusada') return 'ja_aplicada'
    if (pagamento.estado !== 'aguardando') return 'ignorada'
    if (await registro.trocarEstado(pagamentoId, 'aguardando', 'recusada')) return 'recusada'
  }
  throw new Error('Não foi possível aplicar a recusa; o aviso será tentado de novo.')
}
