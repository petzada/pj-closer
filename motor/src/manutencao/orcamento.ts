// Orçamento de uma execução da rotina de manutenção: as tarefas trabalham em lotes pequenos e param
// quando o tempo ou o número de lotes acaba. O que ficou para trás sai na execução seguinte (a
// rotina roda de hora em hora e cada tarefa é idempotente).

/**
 * Tempo de relógio que uma execução pode gastar, somadas todas as tarefas. Quase tudo é espera do
 * D1 e do WhatsMiau (a CPU fica em 1 a 2 s) e o gatilho agendado pode durar até 15 minutos: com o
 * D1 lento, 20 s não davam para terminar a fila do dia, e a sobra empurrava o trabalho de hora em
 * hora. Os lotes (`LOTES_MAXIMOS`) continuam segurando o volume de cada execução.
 */
export const TEMPO_MAXIMO_MS = 120_000

/** Consultas de alteração (lotes) que uma execução pode fazer, somadas todas as tarefas. */
export const LOTES_MAXIMOS = 200

export interface Orcamento {
  /** Ainda dá para fazer mais um lote? */
  resta(): boolean
  /** Conta um lote feito. */
  gastar(): void
}

export function criarOrcamento(
  opcoes: { tempoMs?: number; lotes?: number; relogio?: () => number } = {},
): Orcamento {
  const relogio = opcoes.relogio ?? Date.now
  const inicio = relogio()
  const tempo = opcoes.tempoMs ?? TEMPO_MAXIMO_MS
  let lotes = opcoes.lotes ?? LOTES_MAXIMOS
  return {
    resta: () => lotes > 0 && relogio() - inicio < tempo,
    gastar: () => {
      lotes -= 1
    },
  }
}
