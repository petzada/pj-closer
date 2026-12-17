// Preço de cada modelo, em dólares por milhão de tokens, para estimar o custo de cada conversa.
// Fontes (conferidas de novo em 2026-11-11, na TS2):
// - Anthropic: https://platform.claude.com/docs/en/about-claude/pricing (Claude Haiku 5.5, pedidos
//   de até 100 mil tokens: entrada US$ 0,10, leitura do cache US$ 0,01, saída US$ 0,50 por milhão;
//   acima de 100 mil o preço é cinco vezes maior, o que nunca acontece numa conversa do PJ Closer). A
//   gravação no cache (US$ 0,125 em 5 minutos) entra aqui pelo preço de entrada comum: o uso não
//   separa os tokens gravados, e a diferença é pequena.
// - DeepSeek: https://api-docs.deepseek.com/quick_start/pricing (deepseek-flash, versão
//   DeepSeek-V4.1-Flash-1017). O preço muda entre horário de pico e fora de pico.
import type { IdDoModelo, UsoDoModelo } from '../../contratos/ia'

export interface TabelaDePreco {
  /** Entrada sem cache. */
  entrada: number
  /** Entrada lida do cache. */
  entradaEmCache: number
  saida: number
}

export const PRECO_HAIKU: TabelaDePreco = { entrada: 0.1, entradaEmCache: 0.01, saida: 0.5 }

export const PRECO_DEEPSEEK_FORA_DO_PICO: TabelaDePreco = {
  entrada: 0.15,
  entradaEmCache: 0.003,
  saida: 0.6,
}
export const PRECO_DEEPSEEK_NO_PICO: TabelaDePreco = {
  entrada: 0.3,
  entradaEmCache: 0.006,
  saida: 1.2,
}

/**
 * Pico da DeepSeek: 01h às 04h e 06h às 10h (UTC), de segunda a sexta. Os feriados chineses (fora
 * do pico) não entram na conta: a estimativa erra para cima nesses dias.
 */
export function horarioDePicoDaDeepSeek(quando: Date): boolean {
  const dia = quando.getUTCDay()
  if (dia === 0 || dia === 6) return false
  const hora = quando.getUTCHours()
  return (hora >= 1 && hora < 4) || (hora >= 6 && hora < 10)
}

export function tabelaDePreco(modelo: IdDoModelo, quando: Date = new Date()): TabelaDePreco {
  if (modelo === 'haiku') return PRECO_HAIKU
  return horarioDePicoDaDeepSeek(quando) ? PRECO_DEEPSEEK_NO_PICO : PRECO_DEEPSEEK_FORA_DO_PICO
}

/** Custo estimado de um uso, em dólares. `tokensEntrada` inclui os tokens lidos do cache. */
export function custoEmDolares(
  modelo: IdDoModelo,
  uso: UsoDoModelo,
  quando: Date = new Date(),
): number {
  const preco = tabelaDePreco(modelo, quando)
  const emCache = Math.min(uso.tokensEmCache ?? 0, uso.tokensEntrada)
  const semCache = uso.tokensEntrada - emCache
  return (
    (semCache * preco.entrada + emCache * preco.entradaEmCache + uso.tokensSaida * preco.saida) /
    1_000_000
  )
}

/** Soma dois usos. */
export function somarUso(a: UsoDoModelo, b: UsoDoModelo): UsoDoModelo {
  return {
    tokensEntrada: a.tokensEntrada + b.tokensEntrada,
    tokensSaida: a.tokensSaida + b.tokensSaida,
    tokensEmCache: (a.tokensEmCache ?? 0) + (b.tokensEmCache ?? 0),
  }
}

export const USO_ZERO: UsoDoModelo = { tokensEntrada: 0, tokensSaida: 0, tokensEmCache: 0 }
