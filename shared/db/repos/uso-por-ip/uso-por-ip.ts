// Teto por IP e por dia antes do pagamento (RF4, seção 8): leituras de site, redações e conversas
// simuladas. Tabela global (`global`): o IP não é de nenhuma conta. O IP em claro nunca é gravado:
// vira HMAC-SHA-256 com a chave secreta que quem chama passa (um hash puro de IPv4 se reverte por
// força bruta). A variável de ambiente da chave é pendência serial (M0.4).
// Mesmo desenho de `uso-por-dia`: a soma e o teto ficam no mesmo `insert ... on conflict do update
// ... where`, sem corrida. Os tetos são de quem chama (o E2 fecha os valores).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, lt, sql } from 'drizzle-orm'
import type { Instante } from '../../../contratos/tempo'
import { diaEmBrasilia } from '../../../regras/brasilia'
import type { ItemDeUsoPorIp } from '../../../contratos/onboarding'
import { global } from '../../dono'
import { usoPorIp } from '../../esquema'

/** HMAC-SHA-256 do IP com a chave, em hexadecimal. */
export async function hmacDoIp(ip: string, chave: string): Promise<string> {
  if (!chave) throw new Error('Chave do HMAC do IP ausente.')
  const codificador = new TextEncoder()
  const chaveHmac = await crypto.subtle.importKey(
    'raw',
    codificador.encode(chave),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const assinatura = await crypto.subtle.sign('HMAC', chaveHmac, codificador.encode(ip.trim()))
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function repositorioDeUsoPorIp(d1: D1Database, chaveDoHmac: string) {
  const escopo = global(d1)

  return {
    /** Soma uma unidade se ainda couber no `teto` do dia. `false`: o teto já tinha sido atingido. */
    async consumir(
      ip: string,
      item: ItemDeUsoPorIp,
      teto: number,
      agora: Instante,
    ): Promise<boolean> {
      const dia = diaEmBrasilia(agora)
      if (teto <= 0) return false
      const ipHmac = await hmacDoIp(ip, chaveDoHmac)
      const linhas = await escopo
        .inserir(usoPorIp, { ipHmac, dia, item, quantidade: 1, atualizadoEm: agora })
        .onConflictDoUpdate({
          target: [usoPorIp.ipHmac, usoPorIp.dia, usoPorIp.item],
          set: {
            quantidade: sql`${usoPorIp.quantidade} + 1` as unknown as number,
            atualizadoEm: agora,
          },
          setWhere: lt(usoPorIp.quantidade, teto),
        })
        .returning()
      return linhas.length > 0
    },

    async usados(ip: string, item: ItemDeUsoPorIp, agora: Instante): Promise<number> {
      const ipHmac = await hmacDoIp(ip, chaveDoHmac)
      const linha = await escopo.primeiro(
        usoPorIp,
        and(
          eq(usoPorIp.ipHmac, ipHmac),
          eq(usoPorIp.dia, diaEmBrasilia(agora)),
          eq(usoPorIp.item, item),
        ),
      )
      return linha?.quantidade ?? 0
    },
  }
}
