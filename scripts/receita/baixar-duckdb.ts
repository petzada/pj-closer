// Baixa o binário do DuckDB para a pasta do job, sem instalar nada na máquina (job `processar`).
// Versão e hash fixos: o hash é o `digest` publicado pelo GitHub para o ZIP da release.
//
//   node --experimental-strip-types scripts/receita/baixar-duckdb.ts <pasta>
import { createHash } from 'node:crypto'
import {
  chmodSync,
  createWriteStream,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { abrirArquivoDoZip } from './zip.ts'

const VERSAO = 'v1.5.6'
// Um ZIP por arquitetura: o runner da Receita roda na VM ARM da Oracle em São Paulo.
const ZIPS: Record<string, { zip: string; sha256: string }> = {
  x64: {
    zip: 'duckdb_cli-linux-amd64.zip',
    sha256: '6e89deac1ebbc36eed0291caf8b567b030c7b86ac35998f71854e22b3c5d5e2f',
  },
  arm64: {
    zip: 'duckdb_cli-linux-arm64.zip',
    sha256: 'c544e92c9b7c31fc53c2139802cabd8e2d1b2b3e3f933117f31611239c1402db',
  },
}

async function principal() {
  const pasta = process.argv[2]
  if (!pasta) throw new Error('Informe a pasta de destino.')
  mkdirSync(pasta, { recursive: true })
  const alvo = ZIPS[process.arch]
  if (!alvo) throw new Error(`Arquitetura sem DuckDB configurado: ${process.arch}.`)
  const { zip: ZIP, sha256: SHA256 } = alvo
  const resposta = await fetch(
    `https://github.com/duckdb/duckdb/releases/download/${VERSAO}/${ZIP}`,
  )
  if (!resposta.ok) throw new Error(`O GitHub respondeu ${resposta.status} ao baixar o DuckDB.`)
  const zip = Buffer.from(await resposta.arrayBuffer())
  const hash = createHash('sha256').update(zip).digest('hex')
  if (hash !== SHA256) throw new Error(`Hash do DuckDB não confere (${hash}).`)
  const caminhoDoZip = join(pasta, ZIP)
  writeFileSync(caminhoDoZip, zip)
  const binario = join(pasta, 'duckdb')
  await pipeline(await abrirArquivoDoZip(caminhoDoZip), createWriteStream(binario))
  rmSync(caminhoDoZip)
  chmodSync(binario, 0o755)
  if (readFileSync(binario).subarray(0, 4).toString('latin1') !== '\x7fELF') {
    throw new Error('O binário do DuckDB extraído não é um executável Linux.')
  }
  console.log(`DuckDB ${VERSAO} em ${binario}.`)
}

principal().catch((erro) => {
  console.error((erro as Error).message)
  process.exit(1)
})
