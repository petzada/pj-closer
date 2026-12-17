// Apoio dos testes das regras (não é exportado pelo índice).
import type { Aleatorio } from '../aleatorio'

/** Instante de um horário de Brasília, ex.: `br('2026-11-09T09:00')` (segunda-feira). */
export function br(dataHora: string): number {
  const comSegundos = dataHora.length === 16 ? `${dataHora}:00` : dataHora
  return Date.parse(`${comSegundos}-03:00`)
}

/** Fonte "aleatória" que devolve os valores dados, em ciclo. */
export function sequencia(...valores: number[]): Aleatorio {
  let i = 0
  return () => valores[i++ % valores.length]
}
