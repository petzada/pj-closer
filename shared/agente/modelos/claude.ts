// Claude Opus e Sonnet: os nomes e o uso detalhado de cada chamada (entrada sem cache, cache gravado,
// cache lido e saída), no formato do registro de custo do criador de sites
// (`shared/db/repos/sites/uso-de-ia.ts`). A geração livre, que chamava estes modelos, foi removida;
// as linhas antigas de `uso_de_ia_dos_sites` ainda citam os nomes.

/** Modelos com preço na tabela dos sites (documentação oficial da Anthropic, conferida em 2026-12-07). */
export const MODELOS_CLAUDE = ['claude-opus-5-5', 'claude-sonnet-5-5'] as const
export type ModeloClaude = (typeof MODELOS_CLAUDE)[number]

export interface UsoDoClaude {
  /** Entrada cobrada pelo preço cheio (fora do cache). */
  entrada: number
  /** Entrada gravada no cache (preço de gravação, 5 minutos). */
  cacheGravado: number
  /** Entrada lida do cache. */
  cacheLido: number
  saida: number
}
