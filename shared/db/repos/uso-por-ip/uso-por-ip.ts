// Teto por IP e por dia antes do pagamento (RF4, seção 8): leituras de site, redações e conversas
// simuladas. Tabela global (`global`): o IP não é de nenhuma conta. Só o hash do IP chega aqui.
// Mesmo desenho de `uso-por-dia`: a soma e o teto ficam no mesmo `insert ... on conflict do update
// ... where`, sem corrida. Os tetos são de quem chama (o E2 fecha os valores).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { Instante } from '../../../contratos/tempo'
import { diaEmBrasilia } from '../../../regras/brasilia'
import type { ItemDeUsoPorIp } from '../../contratos-da-fase-a'
import { global } from '../../dono'
import { usoPorIp } from '../../esquema'

export function repositorioDeUsoPorIp(d1: D1Database) {
  const escopo = global(d1)

  return {
    /** Soma uma unidade se ainda couber no `teto` do dia. `false`: o teto já tinha sido atingido. */
    async consumir(
      ipHash: string,
      item: ItemDeUsoPorIp,
      teto: number,
      agora: Instante,
    ): Promise<boolean> {
      const dia = diaEmBrasilia(agora)
      if (teto <= 0) return false
      const linhas = await escopo
        .inserir(usoPorIp, { ipHash, dia, item, quantidade: 1, atualizadoEm: agora })
        .onConflictDoUpdate({
          target: [usoPorIp.ipHash, usoPorIp.dia, usoPorIp.item],
          set: {
            quantidade: sql`${usoPorIp.quantidade} + 1` as unknown as number,
            atualizadoEm: agora,
          },
          setWhere: lt(usoPorIp.quantidade, teto),
        })
        .returning()
      return linhas.length > 0
    },

    async usados(ipHash: string, item: ItemDeUsoPorIp, agora: Instante): Promise<number> {
      const linha = await escopo.primeiro(
        usoPorIp,
        and(
          eq(usoPorIp.ipHash, ipHash),
          eq(usoPorIp.dia, diaEmBrasilia(agora)),
          eq(usoPorIp.item, item),
        ),
      )
      return linha?.quantidade ?? 0
    },
  }
}
