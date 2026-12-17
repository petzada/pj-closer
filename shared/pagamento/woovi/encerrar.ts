// Encerramento de uma recorrência do Pix Automático que não vai mais ser usada (reserva refeita,
// troca de meio, corrida de dois cliques). Usado pelo início do Pix e pela troca de meio.
import { ErroDaWoovi, type ClienteWoovi, type Recorrencia } from './cliente'

/** Ainda pode ser autorizada ou cobrar: ativa, com a autorização criada ou aprovada. */
export function recorrenciaViva(r: Recorrencia): boolean {
  return r.status === 'ACTIVE' && (r.autorizacao === 'CREATED' || r.autorizacao === 'APPROVED')
}

/**
 * Cancela na Woovi uma recorrência que não vai mais ser usada, se ainda estiver viva. Recusa
 * definitiva do cancelamento é conferida de novo, como em `troca.ts` e `cancelar.ts`: já encerrada
 * conta como feito, e uma recorrência só criada (sem autorização) que a Woovi se recusa a cancelar
 * não trava o checkout (fica no log). A autorizada que não cancela lança: ela ainda cobraria.
 */
export async function encerrarRecorrenciaAntiga(
  woovi: ClienteWoovi,
  id: string,
  jaConsultada?: Recorrencia | null,
): Promise<void> {
  const recorrencia = jaConsultada !== undefined ? jaConsultada : await woovi.obterRecorrencia(id)
  if (!recorrencia || !recorrenciaViva(recorrencia)) return
  try {
    await woovi.cancelarRecorrencia(recorrencia.id)
  } catch (erro) {
    if (!(erro instanceof ErroDaWoovi) || erro.incerto) throw erro
    const depois = await woovi.obterRecorrencia(recorrencia.id)
    if (!depois || !recorrenciaViva(depois)) return
    if (depois.autorizacao === 'CREATED') {
      console.error('Woovi recusou cancelar uma recorrência sem autorização', {
        motivo: erro.motivo,
      })
      return
    }
    throw erro
  }
}
