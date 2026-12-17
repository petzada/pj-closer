// Calendário no fuso de Brasília. Toda regra de dia, semana e janela usa estas funções.
//
// O Brasil não tem horário de verão desde 2019: Brasília é UTC-3 o ano inteiro. Usamos o
// deslocamento fixo para que as regras sejam puras e não dependam dos dados de fuso do runtime.

import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'

/** Brasília = UTC - 3h. */
export const DESLOCAMENTO_DE_BRASILIA_MS = 3 * HORA_MS

/** Dia da semana como no banco: 0 = domingo, 1 = segunda ... 6 = sábado. */
export type DiaDaSemana = 0 | 1 | 2 | 3 | 4 | 5 | 6

export interface HorarioDeBrasilia {
  /** AAAA-MM-DD em Brasília (formato de `estados_de_envio_dos_vendedores.dia_da_contagem`). */
  dia: string
  diaDaSemana: DiaDaSemana
  /** Minutos desde a meia-noite de Brasília (0 a 1439). */
  minutosDoDia: number
}

function emRelogioDeBrasilia(instante: Instante): Date {
  return new Date(instante - DESLOCAMENTO_DE_BRASILIA_MS)
}

export function horarioDeBrasilia(instante: Instante): HorarioDeBrasilia {
  const relogio = emRelogioDeBrasilia(instante)
  return {
    dia: relogio.toISOString().slice(0, 10),
    diaDaSemana: relogio.getUTCDay() as DiaDaSemana,
    minutosDoDia: Math.floor((instante - meiaNoiteDeBrasilia(instante)) / MINUTO_MS),
  }
}

/** AAAA-MM-DD do instante em Brasília. */
export function diaEmBrasilia(instante: Instante): string {
  return horarioDeBrasilia(instante).dia
}

/** Instante da meia-noite (em Brasília) do dia que contém `instante`. */
export function meiaNoiteDeBrasilia(instante: Instante): Instante {
  const local = instante - DESLOCAMENTO_DE_BRASILIA_MS
  return Math.floor(local / DIA_MS) * DIA_MS + DESLOCAMENTO_DE_BRASILIA_MS
}

/** Meia-noite (em Brasília) do dia seguinte ao que contém `instante`. */
export function meiaNoiteSeguinte(instante: Instante): Instante {
  return meiaNoiteDeBrasilia(instante) + DIA_MS
}

/** Dias de calendário de Brasília entre dois instantes (`ate` - `de`); 0 no mesmo dia. */
export function diasDeCalendarioEntre(de: Instante, ate: Instante): number {
  return Math.round((meiaNoiteDeBrasilia(ate) - meiaNoiteDeBrasilia(de)) / DIA_MS)
}
