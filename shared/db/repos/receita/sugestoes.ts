// Sugestões de atividades já feitas pela IA, pelo nicho normalizado (tabela global
// `sugestoes_de_atividades`). O mesmo tipo de empresa, digitado por qualquer conta, reaproveita a
// resposta sem chamar a IA de novo (`shared/receita/busca/sugestao.ts`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gte } from 'drizzle-orm'
import type { Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { sugestoesDeAtividades } from '../../esquema'

/** Os códigos guardados para o nicho, se foram guardados a partir de `desde`; senão `null`. */
export async function sugestaoGuardada(
  d1: D1Database,
  nicho: string,
  desde: Instante,
): Promise<string[] | null> {
  const linha = await global(d1).primeiro(
    sugestoesDeAtividades,
    and(eq(sugestoesDeAtividades.nicho, nicho), gte(sugestoesDeAtividades.criadoEm, desde)),
  )
  if (!linha) return null
  return linha.cnaes.split(',').filter((codigo) => /^\d{7}$/.test(codigo))
}

/** Guarda (ou troca) os códigos sugeridos para o nicho. */
export async function guardarSugestao(
  d1: D1Database,
  nicho: string,
  cnaes: string[],
  agora: Instante,
): Promise<void> {
  const valores = { cnaes: cnaes.join(','), criadoEm: agora }
  await global(d1)
    .inserir(sugestoesDeAtividades, { nicho, ...valores })
    .onConflictDoUpdate({ target: sugestoesDeAtividades.nicho, set: valores })
}
