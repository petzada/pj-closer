// O que o módulo de cobrança usa de fora: as APIs da AbacatePay e da Woovi e o provedor de
// WhatsApp. Os testes trocam tudo por simulações (nunca chamam API real nem cobram cartão).
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { apiDoAmbiente, type ApiDaAbacatePay } from '../../../shared/pagamento/abacatepay'
import { clienteDoAmbiente, type ClienteWoovi } from '../../../shared/pagamento/woovi'
import { provedorDoAmbiente } from '../../../shared/whatsapp'
import type { Ambiente } from '../ambiente'

export interface DependenciasDaCobranca {
  /** Lança `AbacatePayNaoConfigurada` sem `ABACATEPAY_API_KEY`. */
  abacatepay(ambiente: Ambiente): ApiDaAbacatePay
  /** `null` sem `WOOVI_APP_ID` (o tratamento do aviso falha com mensagem clara e é repetido). */
  woovi(ambiente: Ambiente): ClienteWoovi | null
  whatsapp(ambiente: Ambiente): ProvedorWhatsApp
}

export const DEPENDENCIAS_PADRAO: DependenciasDaCobranca = {
  abacatepay: (ambiente) => apiDoAmbiente(ambiente),
  woovi: (ambiente) => clienteDoAmbiente(ambiente),
  whatsapp: (ambiente) => provedorDoAmbiente(ambiente),
}
