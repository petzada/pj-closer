// Assinatura por Pix Automático pela Woovi (T41).
//
// - `iniciarPixAutomatico`: reserva a vaga e cria a recorrência; devolve copia e cola e link.
// - `cancelarPixAutomatico`: encerra a recorrência na Woovi e registra o cancelamento.
// - `receberAvisoDaWoovi`: entrada dos avisos (rota `POST /api/pagamento/pix/aviso`).
// - `tratarAvisoDaWoovi`: tratamento do evento `cobranca.aviso` (módulo `cobranca` do motor).
import type { AmbienteComum } from '../../contratos/ambiente'
import { clienteDoAmbiente, type DependenciasDoPix } from './dependencias'

export { cancelarPixAutomatico, type ResultadoDoCancelamento } from './cancelar'
export { ErroDaWoovi, clienteWoovi, type ClienteWoovi } from './cliente'
export { WooviNaoConfigurada, clienteDoAmbiente, type DependenciasDoPix } from './dependencias'
export { receberAvisoDaWoovi } from './entrada'
export {
  PixAbertoAoMesmoTempo,
  iniciarPixAutomatico,
  type DadosDoPagador,
  type ResultadoDoInicio,
} from './iniciar'
export { tratarAvisoDaWoovi, type ResultadoDoTratamento } from './processar'

/** Dependências a partir das variáveis do Worker (motor ou interface). */
export function dependenciasDoPix(
  ambiente: Pick<AmbienteComum, 'DB' | 'WOOVI_APP_ID' | 'WOOVI_API_URL'>,
): DependenciasDoPix {
  return { d1: ambiente.DB, woovi: clienteDoAmbiente(ambiente) }
}
