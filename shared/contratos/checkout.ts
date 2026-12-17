// Planos da fase A e checkout do fim do onboarding (RF7, RF50, RF52). Dono: E9 (Comercial, E9.1).
//
// Interface E9 → E2: `Checkout` inicia o pagamento do plano escolhido no último quadro do
// onboarding e diz quando ele foi pago (o pagamento libera o primeiro envio). Dublê para teste:
// `checkoutDeTeste` em `./dubles`.
//
// Os planos da fase A ainda não entram em `PLANOS_DA_ASSINATURA` (`./assinatura`): os planos
// herdados (`essencial`, `completo`) têm preço, vitrine e textos espalhados pelo código, e trocar a
// lista quebraria tudo isso de uma vez. O E9.1 troca a lista, com os preços, numa issue serial.
import type { Instante } from './tempo'

/** Planos da fase A (RF50, D22.1), na ordem da página de preço. */
export const PLANOS_DA_FASE_A = ['inicial', 'crescimento', 'escala'] as const
export type PlanoDaFaseA = (typeof PLANOS_DA_FASE_A)[number]

/** Meios do checkout da fase A (RF52): cartão (AbacatePay) e Pix (Woovi). */
export const MEIOS_DO_CHECKOUT = ['cartao', 'pix'] as const
export type MeioDoCheckout = (typeof MEIOS_DO_CHECKOUT)[number]

export interface PedidoDeCheckout {
  plano: PlanoDaFaseA
  meio: MeioDoCheckout
  /** Agentes além dos do plano (R$ 197/mês cada). */
  agentesAdicionais: number
  /** Pacotes de +500 empresas abordadas (R$ 97/mês cada). */
  pacotesDeEmpresasExtras: number
}

/** O que a tela faz depois de iniciar. */
export type InicioDoCheckout =
  /** A tela tokeniza o cartão com a chave pública e confirma pelo `pagamentoId`. */
  | { tipo: 'cartao'; pagamentoId: string; valorCentavos: number }
  /** A tela mostra o QR e o copia e cola até `expiraEm`. */
  | {
      tipo: 'pix'
      pagamentoId: string
      valorCentavos: number
      copiaECola: string
      expiraEm: Instante
    }
  /** A conta já tem a assinatura paga: segue sem cobrar de novo. */
  | { tipo: 'ja_paga' }

export const SITUACOES_DO_CHECKOUT = ['sem_pedido', 'aguardando', 'paga', 'recusada'] as const
export type SituacaoDoCheckout = (typeof SITUACOES_DO_CHECKOUT)[number]

/** Interface E9 → E2 (RF7). A implementação nasce presa a uma conta. */
export interface Checkout {
  /**
   * Inicia (ou retoma) o pagamento. Repetir com o mesmo pedido devolve o mesmo pagamento enquanto
   * ele estiver aberto: dois cliques não cobram duas vezes.
   */
  iniciar(pedido: PedidoDeCheckout): Promise<InicioDoCheckout>
  situacao(): Promise<SituacaoDoCheckout>
}
