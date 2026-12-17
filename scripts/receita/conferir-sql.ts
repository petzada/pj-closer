// Confere que as macros do DuckDB (`MACROS_DO_DUCKDB`) dão o mesmo resultado que as funções em
// TypeScript, passando pelos mesmos casos de `shared/receita/carga/casos.ts`. O job `processar`
// do receita.yml roda isto antes de processar: se alguma regra divergir, o job para.
//
//   node --experimental-strip-types scripts/receita/conferir-sql.ts <caminho do duckdb>
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as casos from '../../shared/receita/carga/casos.ts'
import { MACROS_DO_DUCKDB } from '../../shared/receita/carga/regras.ts'

type Valor = string | number | boolean | null

const lit = (v: Valor): string =>
  v === null ? 'NULL' : typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : String(v)
const texto = (v: Valor): string | null => (v === null ? null : String(v))

interface Conferencia {
  regra: string
  /** Expressão SQL sobre as colunas `c0`, `c1`... de cada caso. */
  expressao: string
  linhas: { entrada: Valor[]; esperado: Valor }[]
}

const referencia = `rf_data('${casos.REFERENCIA_DOS_CASOS}')`
const CONFERENCIAS: Conferencia[] = [
  {
    regra: 'telefone',
    expressao: 'rf_telefone(c0, c1)',
    linhas: casos.CASOS_DE_TELEFONE.map((c) => ({
      entrada: [c.ddd, c.numero],
      esperado: c.esperado,
    })),
  },
  {
    regra: 'celular',
    expressao: 'rf_celular(c0)',
    linhas: casos.CASOS_DE_CELULAR.map((c) => ({ entrada: [c.telefone], esperado: c.esperado })),
  },
  {
    regra: 'telefone 1',
    expressao: 'rf_telefone_1(c0, c1)',
    linhas: casos.CASOS_DE_TELEFONES_FINAIS.map((c) => ({
      entrada: [c.a, c.b],
      esperado: c.esperado[0],
    })),
  },
  {
    regra: 'telefone 2',
    expressao: 'rf_telefone_2(c0, c1)',
    linhas: casos.CASOS_DE_TELEFONES_FINAIS.map((c) => ({
      entrada: [c.a, c.b],
      esperado: c.esperado[1],
    })),
  },
  {
    regra: 'natureza',
    expressao: 'rf_natureza_empresarial(c0)',
    linhas: casos.CASOS_DE_NATUREZA.map((c) => ({ entrada: [c.natureza], esperado: c.esperado })),
  },
  {
    regra: 'cnae',
    expressao: 'rf_cnae_aceito(c0)',
    linhas: casos.CASOS_DE_CNAE.map((c) => ({ entrada: [c.cnae], esperado: c.esperado })),
  },
  {
    regra: 'data',
    expressao: 'rf_epoch_ms(rf_data(c0))',
    linhas: casos.CASOS_DE_DATA.map((c) => ({ entrada: [c.texto], esperado: c.esperado })),
  },
  {
    regra: 'mei',
    expressao: `rf_mei(c0, c1, c2, ${referencia})`,
    linhas: casos.CASOS_DE_MEI.map((c) => ({
      entrada: [c.opcao, c.dataDeOpcao, c.dataDeExclusao],
      esperado: c.esperado,
    })),
  },
  {
    regra: 'porte',
    expressao: 'rf_porte(c0, c1)',
    linhas: casos.CASOS_DE_PORTE.map((c) => ({ entrada: [c.codigo, c.mei], esperado: c.esperado })),
  },
  {
    regra: 'razão social',
    expressao: 'rf_razao_social(c0, c1)',
    linhas: casos.CASOS_DE_RAZAO_SOCIAL.map((c) => ({
      entrada: [c.razao, c.natureza],
      esperado: c.esperado,
    })),
  },
  {
    regra: 'titular',
    expressao: 'rf_primeiro_nome(c0, c1)',
    linhas: casos.CASOS_DE_TITULAR.map((c) => ({
      entrada: [c.razao, c.natureza],
      esperado: c.esperado,
    })),
  },
]

function consulta(arquivo: string): string {
  const partes = CONFERENCIAS.flatMap((c) =>
    c.linhas.map((l, i) => {
      const colunas = l.entrada.map(
        (v, j) => `${lit(v)}${typeof v === 'boolean' ? '' : '::VARCHAR'} AS c${j}`,
      )
      return `SELECT '${c.regra}' AS regra, ${i} AS caso, (${c.expressao})::VARCHAR AS resultado FROM (SELECT ${colunas.join(', ')})`
    }),
  )
  return `${MACROS_DO_DUCKDB}\nCOPY (${partes.join('\nUNION ALL\n')}) TO '${arquivo.replace(/\\/g, '/')}' (FORMAT json);`
}

function principal() {
  const duckdb = process.argv[2] ?? 'duckdb'
  const pasta = mkdtempSync(join(tmpdir(), 'conferir-sql-'))
  const arquivo = join(pasta, 'resultado.json')
  const saida = spawnSync(duckdb, ['-batch'], { input: consulta(arquivo), encoding: 'utf8' })
  if (saida.status !== 0) {
    console.error(saida.stderr)
    throw new Error('O DuckDB não rodou as macros das regras.')
  }
  const resultados = readFileSync(arquivo, 'utf8')
    .split('\n')
    .filter((l) => l.trim().startsWith('{'))
    .map((l) => JSON.parse(l) as { regra: string; caso: number; resultado: string | null })
  let divergencias = 0
  let total = 0
  for (const c of CONFERENCIAS) {
    c.linhas.forEach((l, i) => {
      total++
      const r = resultados.find((x) => x.regra === c.regra && x.caso === i)
      const obtido = r?.resultado ?? null
      if (!r || obtido !== texto(l.esperado)) {
        divergencias++
        console.error(
          `Divergência na regra "${c.regra}", caso ${i} (${JSON.stringify(l.entrada)}): esperado ${texto(l.esperado)}, SQL deu ${obtido}`,
        )
      }
    })
  }
  rmSync(pasta, { recursive: true, force: true })
  if (divergencias)
    throw new Error(`${divergencias} de ${total} casos divergem entre o SQL e as regras.`)
  console.log(`Macros do DuckDB conferidas: ${total} casos iguais às regras em TypeScript.`)
}

principal()
