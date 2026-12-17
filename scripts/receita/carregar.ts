// Job `carregar` do receita.yml (runner do GitHub, ambiente `producao` ou `dev`): lê o recorte do
// bucket, importa nas tabelas novas, confere e troca de uma vez (docs/receita-carga.md).
//
// Registra a carga em `cargas` desde o início (`em_andamento`). Sem troca quando:
// - o processamento na VPS falhou (PROCESSAMENTO diferente de `success`): `falhou`;
// - qualquer passo da importação falhou: `falhou`;
// - o volume caiu a menos da metade da última carga `ok` deste banco (R1.8): `recusada`.
// Nesses casos as tabelas novas são apagadas, a base anterior continua e o job sai com erro (o job
// `avisar` manda o Telegram).
//
// Variáveis: ALVO (`producao` | `dev`), MES (`AAAA-MM`), PREFIXO (pasta do recorte no bucket),
// PROCESSAMENTO (resultado do job `processar`).
//
//   pnpm exec tsx scripts/receita/carregar.ts
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  createReadStream,
  createWriteStream,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import {
  COLUNAS,
  ddlDaTabelaNova,
  ddlDoIndiceNovo,
  decidirVolume,
  literal,
  sqlDaTroca,
  sqlDeDescarte,
  sqlDeLimpeza,
  TABELAS_DA_CARGA,
  type TabelaDaCarga,
} from '../../shared/receita/carga/sql-d1'
import { type Alvo, ALVOS, baixarDoBucket, consultar, importar } from './wrangler'

interface Manifesto {
  mes: string
  alvo: Alvo
  totalDeEmpresas: number
  telefonesDeContadorRemovidos: number
  totalDeMunicipios: number
  totalDeCnaes: number
  bytesDoSql: number
  bytesComprimidos: number
  medicoes: Record<string, number>
  pedacos: {
    arquivo: string
    tabela: TabelaDaCarga
    linhas: number
    sha256: string
    bytesDoSql: number
  }[]
}

/** Volume abaixo da regra: a carga é recusada (não é erro de execução). */
class Recusa extends Error {}

const inicio = Date.now()
const log = (msg: string) =>
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(0).padStart(5)} s] ${msg}`)
const resumo = (texto: string) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${texto}\n`)
  console.log(texto)
}

function variavel(nome: string): string {
  const valor = process.env[nome]
  if (!valor) throw new Error(`Falta a variável ${nome}.`)
  return valor
}

function contar(alvo: Alvo, tabela: string): number {
  const [linha] = consultar<{ n: number }>(alvo, `SELECT count(*) AS n FROM ${tabela}`)
  return Number(linha?.n ?? 0)
}

/** Cria as tabelas novas com o formato das vivas (DDL lido do próprio banco: segue as migrations). */
function sqlDasTabelasNovas(alvo: Alvo, cargaId: number): string {
  const ddl: string[] = []
  for (const tabela of TABELAS_DA_CARGA) {
    const objetos = consultar<{ type: string; sql: string }>(
      alvo,
      `SELECT type, sql FROM sqlite_schema WHERE tbl_name = '${tabela}' AND sql IS NOT NULL ORDER BY type DESC`,
    )
    const criacao = objetos.find((o) => o.type === 'table')
    if (!criacao)
      throw new Error(
        `A tabela ${tabela} não existe no banco. As migrations da Receita foram aplicadas?`,
      )
    ddl.push(ddlDaTabelaNova(criacao.sql, tabela, `${tabela}_nova`))
    for (const indice of objetos.filter((o) => o.type === 'index')) {
      ddl.push(ddlDoIndiceNovo(indice.sql, tabela, `${tabela}_nova`, cargaId))
    }
  }
  return ddl.join('\n')
}

async function principal() {
  const alvo = variavel('ALVO') as Alvo
  if (!ALVOS.includes(alvo)) throw new Error(`ALVO inválido: ${alvo}`)
  const mes = variavel('MES')
  const processamento = process.env.PROCESSAMENTO ?? ''
  const pasta = mkdtempSync(join(tmpdir(), `receita-${alvo}-`))
  const arquivoSql = (nome: string) => join(pasta, nome)
  const executarSql = (nome: string, sql: string) => {
    const caminho = arquivoSql(nome)
    appendFileSync(caminho, sql)
    importar(alvo, caminho)
  }

  const [{ id: cargaId }] = consultar<{ id: number }>(
    alvo,
    `INSERT INTO cargas (mes, inicio_em, resultado) VALUES (${literal(mes)}, ${literal(Date.now())}, 'em_andamento') RETURNING id`,
  )
  log(`Carga ${cargaId} do mês ${mes} em ${alvo}.`)

  try {
    if (processamento !== 'success') {
      throw new Error(
        `O processamento na VPS não terminou (job processar: ${processamento || 'não rodou'}). A base anterior continua.`,
      )
    }
    const prefixo = `${variavel('PREFIXO')}/${alvo}`
    baixarDoBucket(`${prefixo}/manifesto.json`, arquivoSql('manifesto.json'))
    const manifesto = JSON.parse(readFileSync(arquivoSql('manifesto.json'), 'utf8')) as Manifesto
    if (manifesto.mes !== mes || manifesto.alvo !== alvo) {
      throw new Error(`O manifesto é de ${manifesto.mes}/${manifesto.alvo}, não de ${mes}/${alvo}.`)
    }

    // A regra do volume primeiro pelo manifesto: recusa sem gastar a importação.
    const [anterior] = consultar<{ total: number | null }>(
      alvo,
      "SELECT total_de_empresas AS total FROM cargas WHERE resultado = 'ok' ORDER BY inicio_em DESC LIMIT 1",
    )
    const totalAnterior = anterior?.total ?? null
    const decisao = decidirVolume(manifesto.totalDeEmpresas, totalAnterior)
    if (!decisao.aceita) throw new Recusa(decisao.motivo)

    log(
      `Baixando ${manifesto.pedacos.length} pedaços (${(manifesto.bytesComprimidos / 1e6).toFixed(0)} MB).`,
    )
    for (const p of manifesto.pedacos) {
      const gz = arquivoSql(p.arquivo)
      baixarDoBucket(`${prefixo}/${p.arquivo}`, gz)
      const hash = createHash('sha256').update(readFileSync(gz)).digest('hex')
      if (hash !== p.sha256) throw new Error(`O pedaço ${p.arquivo} veio corrompido do bucket.`)
    }

    executarSql('00-limpeza.sql', sqlDeLimpeza())
    executarSql('01-tabelas-novas.sql', sqlDasTabelasNovas(alvo, cargaId))
    const tImportacao = Date.now()
    for (const [i, p] of manifesto.pedacos.entries()) {
      const sql = arquivoSql(p.arquivo.replace(/\.gz$/, ''))
      await pipeline(
        createReadStream(arquivoSql(p.arquivo)),
        createGunzip(),
        createWriteStream(sql),
      )
      const t = Date.now()
      try {
        importar(alvo, sql)
      } catch (erro) {
        // A importação de um arquivo é atômica e os inserts são OR REPLACE: repetir é seguro.
        log(
          `Pedaço ${p.arquivo} falhou (${(erro as Error).message.split('\n')[0]}); tentando de novo.`,
        )
        importar(alvo, sql)
      }
      rmSync(sql)
      log(
        `Pedaço ${i + 1}/${manifesto.pedacos.length} (${p.tabela}, ${p.linhas} linhas, ${(p.bytesDoSql / 1e6).toFixed(1)} MB) em ${((Date.now() - t) / 1000).toFixed(1)} s.`,
      )
    }
    const segundosDeImportacao = Math.round((Date.now() - tImportacao) / 1000)

    const esperado: Record<TabelaDaCarga, number> = {
      empresas: manifesto.totalDeEmpresas,
      municipios: manifesto.totalDeMunicipios,
      cnaes: manifesto.totalDeCnaes,
    }
    for (const tabela of TABELAS_DA_CARGA) {
      const n = contar(alvo, `${tabela}_nova`)
      if (n !== esperado[tabela]) {
        throw new Error(`${tabela}_nova ficou com ${n} linhas; o recorte tem ${esperado[tabela]}.`)
      }
    }

    executarSql(
      '99-troca.sql',
      sqlDaTroca({
        cargaId,
        fimEm: Date.now(),
        totalDeEmpresas: manifesto.totalDeEmpresas,
        telefonesDeContadorRemovidos: manifesto.telefonesDeContadorRemovidos,
      }),
    )
    resumo(
      [
        `### Carga ${mes} em ${alvo}: ok`,
        '',
        '| Medida | Valor |',
        '|---|---|',
        `| Empresas | ${manifesto.totalDeEmpresas} (anterior: ${totalAnterior ?? 'primeira carga'}) |`,
        `| Telefones de contador removidos | ${manifesto.telefonesDeContadorRemovidos} |`,
        `| Municípios / CNAEs | ${manifesto.totalDeMunicipios} / ${manifesto.totalDeCnaes} |`,
        `| Pedaços | ${manifesto.pedacos.length} (${(manifesto.bytesDoSql / 1e6).toFixed(0)} MB de SQL, ${(manifesto.bytesComprimidos / 1e6).toFixed(0)} MB comprimidos) |`,
        `| Processamento na VPS | ${Math.round((manifesto.medicoes.segundosTotais ?? 0) / 60)} min |`,
        `| Importação no D1 | ${Math.round(segundosDeImportacao / 60)} min |`,
        `| Carga inteira | ${Math.round((Date.now() - inicio) / 60000)} min |`,
        '',
        `Colunas carregadas: ${COLUNAS.empresas.length} em empresas.`,
      ].join('\n'),
    )
  } catch (erro) {
    const recusada = erro instanceof Recusa
    const motivo = (erro as Error).message.slice(0, 1000)
    try {
      executarSql('98-descarte.sql', sqlDeDescarte())
    } catch {
      log('Não consegui apagar as tabelas novas; a próxima carga apaga.')
    }
    consultar(
      alvo,
      `UPDATE cargas SET resultado = ${literal(recusada ? 'recusada' : 'falhou')}, fim_em = ${literal(Date.now())}, falha = ${literal(motivo)} WHERE id = ${literal(cargaId)}`,
    )
    resumo(
      `### Carga ${mes} em ${alvo}: ${recusada ? 'recusada' : 'falhou'}\n\n${motivo}\n\nA base anterior continua valendo.`,
    )
    throw erro
  } finally {
    rmSync(pasta, { recursive: true, force: true })
  }
}

principal().catch((erro) => {
  console.error(`Carga sem troca: ${(erro as Error).message}`)
  process.exit(1)
})
