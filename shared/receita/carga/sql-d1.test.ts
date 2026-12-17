import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import {
  AcumuladorDeInserts,
  COLUNAS,
  ddlDaTabelaNova,
  ddlDoIndiceNovo,
  decidirVolume,
  literal,
  sqlDaTroca,
  sqlDeDescarte,
  sqlDeLimpeza,
  TABELAS_DA_CARGA,
  type Valor,
} from './sql-d1'

// O banco da Receita em memória, já com as migrations (o mesmo formato da produção). A carga real
// manda estes mesmos textos pelo wrangler, fora dos Workers e da camada de dados (que no banco da
// Receita é só leitura); aqui eles rodam direto no D1, para provar que a troca funciona contra o
// esquema de verdade. Por isso este teste, e só ele, usa `prepare`.
/* eslint-disable no-restricted-syntax */
const receita = env.RECEITA

async function executar(sql: string) {
  const instrucoes = sql
    .split(/;\s*\n/)
    .map((s) => s.trim().replace(/;$/, ''))
    .filter(Boolean)
  await receita.batch(instrucoes.map((s) => receita.prepare(s)))
}

async function linhas<T>(sql: string): Promise<T[]> {
  return (await receita.prepare(sql).all<T>()).results
}

const empresa = (cnpj: string, municipio = '7107'): Valor[] => [
  cnpj,
  "BAR D'ÁGUA",
  'MARIA DA SILVA',
  'Maria',
  '5611201',
  municipio,
  'CENTRO',
  Date.UTC(2026, 9, 1),
  '5511998765432',
  null,
  true,
  'mei',
  '2135',
  true,
]

async function criarTabelasNovas(cargaId: number) {
  const ddl: string[] = []
  for (const tabela of TABELAS_DA_CARGA) {
    const [t] = await linhas<{ sql: string }>(
      `SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = '${tabela}'`,
    )
    ddl.push(ddlDaTabelaNova(t.sql, tabela, `${tabela}_nova`))
    for (const i of await linhas<{ sql: string }>(
      `SELECT sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = '${tabela}' AND sql IS NOT NULL`,
    )) {
      ddl.push(ddlDoIndiceNovo(i.sql, tabela, `${tabela}_nova`, cargaId))
    }
  }
  await executar(ddl.join('\n'))
}

describe('SQL da carga no D1 da Receita', () => {
  it('escreve literais seguros', () => {
    expect(literal(null)).toBe('NULL')
    expect(literal(true)).toBe('1')
    expect(literal(false)).toBe('0')
    expect(literal(1767225600000)).toBe('1767225600000')
    expect(literal("D'ÁGUA\nX")).toBe("'D''ÁGUA X'")
  })

  it('junta as linhas em instruções abaixo do limite', () => {
    const acumulador = new AcumuladorDeInserts('empresas_nova', COLUNAS.empresas, 1_000)
    const fechadas: string[] = []
    for (let i = 0; i < 40; i++) {
      const f = acumulador.acrescentar(empresa(String(i).padStart(14, '0')))
      if (f) fechadas.push(f)
    }
    fechadas.push(acumulador.fechar()!)
    expect(acumulador.fechar()).toBeNull()
    expect(fechadas.length).toBeGreaterThan(5)
    for (const f of fechadas) {
      expect(new TextEncoder().encode(f).length).toBeLessThan(1_000)
      expect(f).toMatch(/^INSERT OR REPLACE INTO empresas_nova \(cnpj, .*\) VALUES \(.*\);$/s)
    }
    const total = fechadas.join('').match(/\('0000/g)?.length
    expect(total).toBe(40)
    expect(() => new AcumuladorDeInserts('t', ['a'], 30).acrescentar(['x'.repeat(50)])).toThrow()
  })

  it('reescreve o DDL da tabela e dos índices para a tabela nova', () => {
    expect(
      ddlDaTabelaNova('CREATE TABLE "empresas" (\n\t`cnpj` text)', 'empresas', 'empresas_nova'),
    ).toBe('CREATE TABLE `empresas_nova` (\n\t`cnpj` text);')
    expect(() =>
      ddlDaTabelaNova('CREATE TABLE `cargas` (x)', 'empresas', 'empresas_nova'),
    ).toThrow()
    expect(
      ddlDoIndiceNovo(
        'CREATE INDEX `empresas_busca_idx_c3` ON "empresas" (`municipio`,`cnae`)',
        'empresas',
        'empresas_nova',
        7,
      ),
    ).toBe('CREATE INDEX `empresas_busca_idx_c7` ON `empresas_nova` (`municipio`,`cnae`);')
    expect(
      ddlDoIndiceNovo('CREATE UNIQUE INDEX x ON empresas (cnpj)', 'empresas', 'empresas_nova', 2),
    ).toBe('CREATE UNIQUE INDEX `x_c2` ON `empresas_nova` (cnpj);')
  })

  it('decide o volume pela regra da metade (R1.8)', () => {
    expect(decidirVolume(100, null)).toEqual({ aceita: true })
    expect(decidirVolume(50, 100)).toEqual({ aceita: true })
    expect(decidirVolume(49, 100)).toMatchObject({ aceita: false })
    expect(decidirVolume(0, null)).toMatchObject({ aceita: false })
  })

  it('importa nas tabelas novas e troca de uma vez, duas cargas seguidas', async () => {
    await executar(
      "INSERT INTO empresas (cnpj, razao_social, cnae, municipio, aberta_em, porte, natureza) VALUES ('11111111000111', 'ANTIGA', '5611201', '7107', 0, 'micro', '2062');\nINSERT INTO cargas (id, mes, inicio_em, resultado) VALUES (1, '2026-10', 1, 'em_andamento'), (2, '2026-11', 2, 'em_andamento'), (3, '2026-12', 3, 'em_andamento');",
    )

    for (const [cargaId, cnpjs] of [
      [2, ['22222222000122', '33333333000133']],
      [3, ['44444444000144']],
    ] as const) {
      await executar(sqlDeLimpeza())
      await criarTabelasNovas(cargaId)
      const acumulador = new AcumuladorDeInserts('empresas_nova', COLUNAS.empresas)
      const muni = new AcumuladorDeInserts('municipios_nova', COLUNAS.municipios)
      const cnae = new AcumuladorDeInserts('cnaes_nova', COLUNAS.cnaes)
      for (const c of cnpjs) acumulador.acrescentar(empresa(c))
      muni.acrescentar(['7107', 'São Paulo', 'SP', 'sao paulo'])
      cnae.acrescentar(['5611201', 'Restaurantes e similares'])
      // Repetir um pedaço não quebra (INSERT OR REPLACE).
      const pedaco = [acumulador.fechar(), muni.fechar(), cnae.fechar()].join('\n')
      await executar(pedaco)
      await executar(pedaco)
      // Antes da troca, a busca ainda vê a base anterior.
      expect((await linhas<{ n: number }>('SELECT count(*) AS n FROM empresas_nova'))[0].n).toBe(
        cnpjs.length,
      )
      await executar(
        sqlDaTroca({
          cargaId,
          fimEm: 99,
          totalDeEmpresas: cnpjs.length,
          telefonesDeContadorRemovidos: 4,
        }),
      )
      expect(
        (await linhas<{ cnpj: string }>('SELECT cnpj FROM empresas ORDER BY cnpj')).map(
          (l) => l.cnpj,
        ),
      ).toEqual(cnpjs)
    }

    // A base anterior fica guardada até a carga seguinte.
    expect(
      (await linhas<{ cnpj: string }>('SELECT cnpj FROM empresas_anterior')).map((l) => l.cnpj),
    ).toEqual(['22222222000122', '33333333000133'])
    const [carga] = await linhas<Record<string, unknown>>('SELECT * FROM cargas WHERE id = 3')
    expect(carga).toMatchObject({
      resultado: 'ok',
      fim_em: 99,
      total_de_empresas: 1,
      telefones_de_contador_removidos: 4,
    })
    // Os índices de busca continuam na tabela viva, com o sufixo da carga.
    const indices = await linhas<{ name: string }>(
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'empresas' AND sql IS NOT NULL ORDER BY name",
    )
    expect(indices.map((i) => i.name)).toEqual(['empresas_busca_idx_c3', 'empresas_cnae_idx_c3'])
    const [municipio] = await linhas<Record<string, unknown>>('SELECT * FROM municipios')
    expect(municipio).toEqual({
      codigo: '7107',
      nome: 'São Paulo',
      uf: 'SP',
      nome_normalizado: 'sao paulo',
    })

    // Carga recusada: só as tabelas novas somem.
    await executar(sqlDeLimpeza())
    await criarTabelasNovas(4)
    await executar(sqlDeDescarte())
    expect(
      await linhas("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE '%_nova'"),
    ).toEqual([])
    expect((await linhas<{ n: number }>('SELECT count(*) AS n FROM empresas'))[0].n).toBe(1)
  })
})
