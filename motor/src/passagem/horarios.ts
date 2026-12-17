// Quando saem os lembretes de uma passagem não assumida: 2 horas depois e no dia seguinte, sempre
// entre 8h e 20h de Brasília (para não acordar ninguém). Funções puras.
import { HORA_MS, MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import {
  horarioDeBrasilia,
  meiaNoiteDeBrasilia,
  meiaNoiteSeguinte,
} from '../../../shared/regras/brasilia'
import type { Lembrete } from '../../../shared/db/repos/passagens/passagens'

/** Lembretes só entre 8h (inclusive) e 20h (exclusive) de Brasília. */
export const INICIO_DOS_LEMBRETES_MIN = 8 * 60
export const FIM_DOS_LEMBRETES_MIN = 20 * 60

export function dentroDoHorarioDeLembrete(instante: Instante): boolean {
  const { minutosDoDia } = horarioDeBrasilia(instante)
  return minutosDoDia >= INICIO_DOS_LEMBRETES_MIN && minutosDoDia < FIM_DOS_LEMBRETES_MIN
}

/** O próprio instante, se estiver no horário; senão, as 8h seguintes de Brasília. */
export function proximoHorarioDeLembrete(instante: Instante): Instante {
  const { minutosDoDia } = horarioDeBrasilia(instante)
  if (minutosDoDia < INICIO_DOS_LEMBRETES_MIN)
    return meiaNoiteDeBrasilia(instante) + INICIO_DOS_LEMBRETES_MIN * MINUTO_MS
  if (minutosDoDia >= FIM_DOS_LEMBRETES_MIN)
    return meiaNoiteSeguinte(instante) + INICIO_DOS_LEMBRETES_MIN * MINUTO_MS
  return instante
}

/** Lembrete de 2 horas: 2 horas depois da passagem, empurrado para as 8h se cair de madrugada. */
export function horarioDoLembrete2h(passagemEm: Instante): Instante {
  return proximoHorarioDeLembrete(passagemEm + 2 * HORA_MS)
}

/**
 * Lembrete do dia seguinte: no dia seguinte (calendário de Brasília), no mesmo horário da passagem,
 * dentro do horário de lembrete. Passagem de madrugada lembra às 8h do dia seguinte; passagem
 * depois das 20h lembra às 8h do outro dia.
 */
export function horarioDoLembreteDoDiaSeguinte(passagemEm: Instante): Instante {
  const mesmoHorario =
    meiaNoiteSeguinte(passagemEm) + (passagemEm - meiaNoiteDeBrasilia(passagemEm))
  return proximoHorarioDeLembrete(mesmoHorario)
}

/**
 * Qual lembrete sai agora, ou `null`. "Não antes de": vale `horario <= agora`. Fora do horário de
 * lembrete nada sai (um lembrete atrasado espera as 8h). Se os dois venceram (rotina parada), sai só
 * o do dia seguinte, que encerra os lembretes.
 */
export function lembreteDaVez(
  passagem: {
    criadoEm: Instante
    lembrete2hEm: Instante | null
    lembreteDiaSeguinteEm: Instante | null
  },
  agora: Instante,
): Lembrete | null {
  if (!dentroDoHorarioDeLembrete(agora)) return null
  if (passagem.lembreteDiaSeguinteEm !== null) return null
  if (horarioDoLembreteDoDiaSeguinte(passagem.criadoEm) <= agora) return 'lembrete_dia_seguinte'
  if (passagem.lembrete2hEm === null && horarioDoLembrete2h(passagem.criadoEm) <= agora)
    return 'lembrete_2h'
  return null
}
