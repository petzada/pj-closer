// O que o módulo de cobrança usa de fora: as APIs da AbacatePay e da Woovi e o provedor de
// WhatsApp. Os testes trocam tudo por simulações (nunca chamam API real nem cobram cartão).
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { apiDoAmbiente, type ApiDaAbacatePay } from '../../../shared/pagamento/abacatepay'
import type { PortasDoCheckout } from '../../../shared/pagamento/checkout-avisos'
import { clienteDoAmbiente, type ClienteWoovi } from '../../../shared/pagamento/woovi'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import type { Ambiente } from '../ambiente'

export interface DependenciasDaCobranca {
  /** Lança `AbacatePayNaoConfigurada` sem `ABACATEPAY_API_KEY`. */
  abacatepay(ambiente: Ambiente): ApiDaAbacatePay
  /** `null` sem `WOOVI_APP_ID` (o tratamento do aviso falha com mensagem clara e é repetido). */
  woovi(ambiente: Ambiente): ClienteWoovi | null
  whatsapp(ambiente: Ambiente): ProvedorWhatsApp
  /**
   * Portas do checkout da fase A no D1 (pagamentos, conta dona, mandatos pendentes). `null` (ou
   * ausente): o checkout não está ligado e todo aviso segue para o tratamento herdado.
   */
  checkout?(ambiente: Ambiente): PortasDoCheckout | null
}

export const DEPENDENCIAS_PADRAO: DependenciasDaCobranca = {
  abacatepay: (ambiente) => apiDoAmbiente(ambiente),
  woovi: (ambiente) => clienteDoAmbiente(ambiente),
  whatsapp: (ambiente) => provedorDoAmbiente(ambiente),
  // TODO(#104): as portas no D1 (registro dos pagamentos do checkout, conta dona e mandatos
  // pendentes entre contas) chegam com a issue serial; até lá o checkout não abre pagamentos.
  checkout: () => null,
}
