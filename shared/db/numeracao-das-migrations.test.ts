// Numeração das migrations: cada número `NNNN_` aparece uma vez só e a sequência não pula.
//
// O `wrangler d1 migrations apply` registra cada migration pelo NOME do arquivo (`d1_migrations`):
// dois PRs paralelos que escolhem o mesmo número não quebram o deploy, mas deixam a ordem ambígua e
// escondem a colisão. Este teste roda no CI do PR e no CI da main depois de cada merge; como a
// entrega ao dev só sai com o CI da main verde, uma colisão nova trava o pacote ANTES de qualquer
// ambiente aplicar a migration, e aí renomear o arquivo que entrou por último é seguro.
//
// Uma migration já aplicada no dev ou na produção nunca é renomeada (o wrangler a rodaria de novo).
// As colisões que chegaram a ser aplicadas ficam em `COLISOES_JA_APLICADAS`, com o motivo.
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

/**
 * Números repetidos que já rodaram nos dois ambientes: congelados, não renomeie. Vazio desde a
 * consolidação da M0.1 (`0001_esquema_inicial.sql`).
 */
const COLISOES_JA_APLICADAS: Record<string, string[]> = {}

const nomes = env.MIGRATIONS_DE_TESTE.map((m) => m.name)

function numero(nome: string): string {
  return nome.slice(0, 4)
}

describe('numeração das migrations', () => {
  it('todo arquivo começa com quatro dígitos e um sublinhado', () => {
    expect(nomes.filter((nome) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(nome))).toEqual([])
  })

  it('nenhum número se repete (fora as colisões já aplicadas)', () => {
    const porNumero = new Map<string, string[]>()
    for (const nome of nomes) {
      porNumero.set(numero(nome), [...(porNumero.get(numero(nome)) ?? []), nome])
    }
    const repetidos = [...porNumero.entries()]
      .filter(([, arquivos]) => arquivos.length > 1)
      .filter(([n, arquivos]) => {
        const conhecidos = COLISOES_JA_APLICADAS[n]
        return !conhecidos || [...arquivos].sort().join() !== [...conhecidos].sort().join()
      })
      .map(
        ([n, arquivos]) =>
          `${n}: ${arquivos.join(', ')} — renomeie a que entrou por último para o próximo número livre`,
      )
    expect(repetidos).toEqual([])
  })

  it('a sequência começa em 0001 e não pula número', () => {
    const numeros = [...new Set(nomes.map((nome) => Number(numero(nome))))].sort((a, b) => a - b)
    expect(numeros).toEqual(numeros.map((_, i) => i + 1))
  })
})
