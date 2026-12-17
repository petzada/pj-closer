// Os horários que o agente oferece ao lead (RF32): 2 ou 3 opções nas próximas 72 horas, na ordem da
// roleta (RF39). O E5 chama isto com a agenda dos responsáveis e a ordem da roleta, e manda as
// opções na conversa; a escolhida vai para o `MarcadorDeReuniao` (`./marcador`).
import type { AgendaDosResponsaveis, HorarioLivre } from '../contratos/agenda'
import { HORA_MS, type Instante } from '../contratos/tempo'
import type { IdUsuarioDaConta } from '../contratos/usuarios-da-conta'

/** Janela da oferta (RF32). */
export const JANELA_DA_OFERTA_MS = 72 * HORA_MS
/** Nenhuma opção começa em menos de 2 horas: dá tempo de o lead ver e responder. */
export const ANTECEDENCIA_DA_OFERTA_MS = 2 * HORA_MS
/** Duração da reunião enquanto a conta não escolhe outra. */
export const DURACAO_PADRAO_DA_REUNIAO_MINUTOS = 30
export const MAXIMO_DE_OPCOES = 3

export async function ofertaDeHorarios(
  agenda: AgendaDosResponsaveis,
  responsaveis: IdUsuarioDaConta[],
  agora: Instante,
  duracaoMinutos = DURACAO_PADRAO_DA_REUNIAO_MINUTOS,
): Promise<HorarioLivre[]> {
  if (!responsaveis.length) return []
  return agenda.horariosLivres({
    responsaveis,
    de: agora + ANTECEDENCIA_DA_OFERTA_MS,
    ate: agora + JANELA_DA_OFERTA_MS,
    duracaoMinutos,
    maximo: MAXIMO_DE_OPCOES,
  })
}
