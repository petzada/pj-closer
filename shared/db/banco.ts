// Abre o D1 com o Drizzle. Só os arquivos de `shared/db/` (fora de `repos/`) importam daqui: o
// resto do código chega ao banco por `daConta`, `global` ou `entreContas`, de `./dono`.
import type { D1Database } from '@cloudflare/workers-types'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'

export type Banco = DrizzleD1Database

export function abrirBanco(d1: D1Database): Banco {
  return drizzle(d1)
}
