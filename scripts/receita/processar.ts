// Processamento mensal da base da Receita, no runner da VPS (job `processar` do receita.yml).
// Baixa Estabelecimentos, Empresas, Simples, Municípios e CNAEs do mês (nunca Sócios), filtra com o
// DuckDB e gera os dois recortes (produção: Brasil, 12 meses; dev: SP, 3 meses) em pedaços de SQL
// comprimidos, prontos para `wrangler d1 execute --file`. Não fala com a Cloudflare: o envio ao
// bucket é do `enviar.ts`, e a carga no D1 é do job `carregar`, no runner do GitHub.
//
// Os CSVs nunca vão descompactados para o disco: cada ZIP é lido em fluxo (`zip.ts`) e entra no
// DuckDB pela entrada padrão (`/dev/stdin`). Cada ZIP é apagado assim que é lido; o próximo já vem
// baixando enquanto isso.
//
//   node --experimental-strip-types scripts/receita/processar.ts \
//     --mes 2026-11 --pasta /tmp/receita --saida /tmp/receita/saida --duckdb /tmp/receita/duckdb
//
// Opcionais: --referencia AAAA-MM-DD (padrão: hoje, UTC), --linhas-por-pedaco (padrão 100000),
// --threads (padrão 3), --memoria (padrão 6GB), --zips <pasta> (usa os ZIPs já baixados nessa pasta,
// sem falar com a Receita e sem apagá-los: só para medir). RECEITA_TESTE_LOCAL=1 permite rodar fora do Linux
// (para medir numa máquina de desenvolvimento): aí cada CSV vai, um por vez, para um arquivo
// temporário, porque só o Linux tem `/dev/stdin`.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import {
  JANELA_DE_DEV_DIAS,
  JANELA_DE_PRODUCAO_DIAS,
  MACROS_DO_DUCKDB,
  MATRIZ,
  MINIMO_DE_EMPRESAS_DO_CONTADOR,
  nomeNormalizado,
  nomeParaExibir,
  SITUACAO_ATIVA,
  UF_DE_DEV,
} from '../../shared/receita/carga/regras.ts'
import {
  AcumuladorDeInserts,
  COLUNAS,
  type TabelaDaCarga,
  type Valor,
} from '../../shared/receita/carga/sql-d1.ts'
import {
  arquivosDaCarga,
  COMPARTILHAMENTO_DA_RECEITA,
  CORPO_DO_PROPFIND,
  grupoDoArquivo,
  type ItemDoWebdav,
  lerPropfind,
  PASTA_DO_CNPJ,
  situacaoDoMes,
  WEBDAV_DA_RECEITA,
} from '../../shared/receita/carga/webdav.ts'
import { abrirArquivoDoZip } from './zip.ts'

// ---------------------------------------------------------------------------------------------
// Argumentos
// ---------------------------------------------------------------------------------------------

function argumento(nome: string, padrao?: string): string {
  const i = process.argv.indexOf(`--${nome}`)
  const valor = i >= 0 ? process.argv[i + 1] : padrao
  if (valor === undefined) throw new Error(`Falta o argumento --${nome}.`)
  return valor
}

const MES = argumento('mes')
if (!/^[0-9]{4}-[0-9]{2}$/.test(MES)) throw new Error('--mes deve ser AAAA-MM.')
const PASTA = argumento('pasta')
const SAIDA = argumento('saida')
const DUCKDB = argumento('duckdb')
const REFERENCIA = argumento('referencia', new Date().toISOString().slice(0, 10))
const LINHAS_POR_PEDACO = Number(argumento('linhas-por-pedaco', '100000'))
const THREADS = Number(argumento('threads', '3'))
const MEMORIA = argumento('memoria', '6GB')
const ZIPS = process.argv.includes('--zips') ? argumento('zips') : null
const LOCAL = process.env.RECEITA_TESTE_LOCAL === '1'
if (process.platform !== 'linux' && !LOCAL) {
  throw new Error(
    'O processamento lê os CSVs por /dev/stdin e só roda no Linux (RECEITA_TESTE_LOCAL=1 para medir fora dele).',
  )
}

const BANCO = join(PASTA, 'recorte.duckdb')
const caminhoSql = (p: string) => p.replace(/\\/g, '/').replaceAll("'", "''")

const inicio = Date.now()
const medicoes: Record<string, number> = {}
const log = (msg: string) =>
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(0).padStart(5)} s] ${msg}`)

// ---------------------------------------------------------------------------------------------
// Receita (WebDAV público)
// ---------------------------------------------------------------------------------------------

const AUTORIZACAO = `Basic ${Buffer.from(`${COMPARTILHAMENTO_DA_RECEITA}:`).toString('base64')}`
const urlDoMes = `${WEBDAV_DA_RECEITA}/${PASTA_DO_CNPJ}/${MES}`

async function listarMes(): Promise<ItemDoWebdav[]> {
  const resposta = await fetch(`${urlDoMes}/`, {
    method: 'PROPFIND',
    headers: { authorization: AUTORIZACAO, depth: '1', 'content-type': 'application/xml' },
    body: CORPO_DO_PROPFIND,
  })
  if (resposta.status !== 207)
    throw new Error(`A Receita respondeu ${resposta.status} ao listar ${MES}.`)
  return lerPropfind(await resposta.text())
}

async function baixar(item: ItemDoWebdav): Promise<string> {
  const destino = join(PASTA, item.nome)
  for (let tentativa = 1; ; tentativa++) {
    try {
      const resposta = await fetch(`${urlDoMes}/${encodeURIComponent(item.nome)}`, {
        headers: { authorization: AUTORIZACAO },
      })
      if (!resposta.ok || !resposta.body) throw new Error(`HTTP ${resposta.status}`)
      await pipeline(Readable.fromWeb(resposta.body as never), createWriteStream(destino))
      const tamanho = statSync(destino).size
      if (item.tamanho && tamanho !== item.tamanho) {
        throw new Error(`veio com ${tamanho} bytes, a listagem diz ${item.tamanho}`)
      }
      return destino
    } catch (erro) {
      rmSync(destino, { force: true })
      if (tentativa >= 4)
        throw new Error(`Falha ao baixar ${item.nome}: ${(erro as Error).message}`)
      log(`Download de ${item.nome} falhou (${(erro as Error).message}); tentando de novo.`)
      await new Promise((r) => setTimeout(r, 30_000 * tentativa))
    }
  }
}

function zipsLocais(pasta: string): ItemDoWebdav[] {
  return readdirSync(pasta)
    .filter((nome) => nome.endsWith('.zip'))
    .map((nome) => ({
      nome,
      pasta: false,
      tamanho: statSync(join(pasta, nome)).size,
      modificadoEm: 0,
    }))
}

// ---------------------------------------------------------------------------------------------
// DuckDB
// ---------------------------------------------------------------------------------------------

const CONFIGURACAO = `
SET threads = ${THREADS};
SET memory_limit = '${MEMORIA}';
SET preserve_insertion_order = false;
SET temp_directory = '${caminhoSql(join(PASTA, 'duckdb-tmp'))}';
${MACROS_DO_DUCKDB}`

function latin1ParaUtf8(origem: Readable): Readable {
  const conversor = new Transform({
    transform(pedaco: Buffer, _codificacao, pronto) {
      pronto(null, Buffer.from(pedaco.toString('latin1'), 'utf8'))
    },
  })
  // `pipe` não repassa o erro da origem: sem isto, um ZIP corrompido travaria a leitura.
  origem.on('error', (erro) => conversor.destroy(erro))
  return origem.pipe(conversor)
}

/** Roda SQL no banco do recorte. Com `csv`, o CSV do ZIP entra pela entrada padrão. */
async function duckdb(sql: string, zip?: string): Promise<void> {
  let origem = '/dev/stdin'
  let temporario: string | null = null
  // Os CSVs da Receita são Latin-1. O decodificador do DuckDB recusa bytes que o Latin-1 aceita
  // ("File is not latin-1 encoded" no Estabelecimentos8, 30/11/2026): o Node converte para UTF-8 no
  // caminho (um byte, um caractere: nunca falha nem corta caractere entre pedaços).
  let entrada: Readable | null = zip ? latin1ParaUtf8(await abrirArquivoDoZip(zip)) : null
  if (entrada && LOCAL && process.platform !== 'linux') {
    temporario = join(PASTA, 'csv-temporario.csv')
    await pipeline(entrada, createWriteStream(temporario))
    origem = temporario
    entrada = null
  }
  const argumentos = [
    BANCO,
    '-batch',
    '-bail',
    '-c',
    `${CONFIGURACAO}\n${sql.replaceAll('{CSV}', caminhoSql(origem))}`,
  ]
  // A entrada padrão que o Node dá ao filho é um socket (o libuv usa socketpair), e o DuckDB só lê
  // `/dev/stdin` quando é arquivo ou pipe ("No files found that match the pattern", 1º run na VPS).
  // O `cat` no meio entrega ao DuckDB um pipe de verdade; o código de saída é o do DuckDB.
  const filho = entrada
    ? spawn('sh', ['-c', 'cat | "$0" "$@"', DUCKDB, ...argumentos], {
        stdio: ['pipe', 'inherit', 'pipe'],
      })
    : spawn(DUCKDB, argumentos, { stdio: ['ignore', 'inherit', 'pipe'] })
  let erro = ''
  filho.stderr!.on('data', (d) => (erro += d))
  const fim = new Promise<number>((resolve, reject) => {
    filho.on('error', reject)
    filho.on('close', (codigo) => resolve(codigo ?? 1))
  })
  if (entrada) {
    // O DuckDB pode terminar antes de ler tudo (erro de SQL): o EPIPE aparece no código de saída.
    filho.stdin!.on('error', () => {})
    await pipeline(entrada, filho.stdin!).catch(() => {})
  }
  const codigo = await fim
  if (temporario) rmSync(temporario, { force: true })
  if (codigo !== 0) throw new Error(`DuckDB saiu com ${codigo}: ${erro.trim().slice(0, 2000)}`)
}

const colunasDoCsv = (n: number) =>
  `{${Array.from({ length: n }, (_, i) => `'c${String(i).padStart(2, '0')}': 'VARCHAR'`).join(', ')}}`

/** Leitura dos CSVs da Receita: `;`, aspas, Latin-1, sem cabeçalho. Linha quebrada vai para a contagem de rejeitadas. */
const lerCsv = (colunas: number) =>
  `read_csv('{CSV}', delim = ';', quote = '"', escape = '"', header = false, encoding = 'utf-8', auto_detect = false, columns = ${colunasDoCsv(colunas)}, store_rejects = true, rejects_table = 'rejeitadas_agora', rejects_scan = 'rejeitadas_scan_agora')`

const REFERENCIA_SQL = `DATE '${REFERENCIA}'`
const CORTE_SQL = `(${REFERENCIA_SQL} - INTERVAL ${JANELA_DE_PRODUCAO_DIAS} DAY)::DATE`
const CORTE_DE_DEV_SQL = `(${REFERENCIA_SQL} - INTERVAL ${JANELA_DE_DEV_DIAS} DAY)::DATE`

const INICIO_SQL = `
CREATE TABLE telefones_ativos (cnpj_basico VARCHAR, telefone VARCHAR);
CREATE TABLE municipio_uf (municipio VARCHAR, uf VARCHAR, n BIGINT);
CREATE TABLE candidatos (cnpj_basico VARCHAR, ordem VARCHAR, dv VARCHAR, fantasia VARCHAR, inicio DATE,
  cnae VARCHAR, bairro VARCHAR, uf VARCHAR, municipio VARCHAR, t1 VARCHAR, t2 VARCHAR);
CREATE TABLE empresas_rf (cnpj_basico VARCHAR, razao VARCHAR, natureza VARCHAR, porte VARCHAR);
CREATE TABLE simples_rf (cnpj_basico VARCHAR, mei BOOLEAN);
CREATE TABLE municipios_rf (codigo VARCHAR, nome VARCHAR);
CREATE TABLE cnaes_rf (codigo VARCHAR, descricao VARCHAR);
CREATE TABLE rejeitadas (arquivo VARCHAR, linhas BIGINT);
`

const contarRejeitadas = (arquivo: string) =>
  `INSERT INTO rejeitadas SELECT '${arquivo}', count(*) FROM rejeitadas_agora;`

/** SQL de cada grupo de arquivos. As colunas seguem o leiaute dos dados abertos do CNPJ. */
function sqlDoArquivo(nome: string): string {
  switch (grupoDoArquivo(nome)) {
    // 0 cnpj_basico, 1 ordem, 2 dv, 3 matriz/filial, 4 nome fantasia, 5 situação, 10 início da
    // atividade, 11 CNAE principal, 17 bairro, 19 UF, 20 município, 21-24 DDD e telefone 1 e 2.
    // O e-mail (27) não é lido.
    case 'Estabelecimentos':
      return `
CREATE TEMP TABLE lote AS
SELECT c00 AS cnpj_basico, c01 AS ordem, c02 AS dv, c03 AS matriz, c04 AS fantasia, c10 AS inicio,
  c11 AS cnae, c17 AS bairro, c19 AS uf, c20 AS municipio,
  rf_telefone(c21, c22) AS t1, rf_telefone(c23, c24) AS t2
FROM ${lerCsv(30)}
WHERE c05 = '${SITUACAO_ATIVA}';
INSERT INTO telefones_ativos
  SELECT DISTINCT cnpj_basico, telefone FROM (
    SELECT cnpj_basico, t1 AS telefone FROM lote UNION ALL SELECT cnpj_basico, t2 FROM lote
  ) WHERE telefone IS NOT NULL;
INSERT INTO municipio_uf SELECT municipio, uf, count(*) FROM lote GROUP BY ALL;
INSERT INTO candidatos
  SELECT cnpj_basico, ordem, dv, fantasia, rf_data(inicio), cnae, bairro, uf, municipio, t1, t2
  FROM lote
  WHERE matriz = '${MATRIZ}' AND rf_cnae_aceito(cnae)
    AND rf_data(inicio) BETWEEN ${CORTE_SQL} AND ${REFERENCIA_SQL}
    AND (t1 IS NOT NULL OR t2 IS NOT NULL);
${contarRejeitadas(nome)}`
    // 0 cnpj_basico, 1 razão social, 2 natureza, 3 qualificação, 4 capital, 5 porte, 6 ente.
    case 'Empresas':
      return `
INSERT INTO empresas_rf
  SELECT c00, c01, c02, c05 FROM ${lerCsv(7)}
  WHERE c00 IN (SELECT cnpj_basico FROM candidatos);
${contarRejeitadas(nome)}`
    // 0 cnpj_basico, 1 opção Simples, 2 e 3 datas, 4 opção MEI, 5 data de opção, 6 data de exclusão.
    case 'Simples':
      return `
INSERT INTO simples_rf
  SELECT c00, rf_mei(c04, c05, c06, ${REFERENCIA_SQL}) FROM ${lerCsv(7)}
  WHERE c00 IN (SELECT cnpj_basico FROM candidatos);
${contarRejeitadas(nome)}`
    case 'Municipios':
      return `INSERT INTO municipios_rf SELECT c00, trim(c01) FROM ${lerCsv(2)};\n${contarRejeitadas(nome)}`
    case 'Cnaes':
      return `INSERT INTO cnaes_rf SELECT c00, trim(c01) FROM ${lerCsv(2)};\n${contarRejeitadas(nome)}`
    default:
      throw new Error(`Arquivo inesperado: ${nome}`)
  }
}

const exportar = (consulta: string, arquivo: string) =>
  `COPY (${consulta}) TO '${caminhoSql(join(PASTA, arquivo))}' (FORMAT json);`

const FINAL_SQL = `
CREATE TABLE contadores AS
  SELECT telefone FROM telefones_ativos GROUP BY telefone
  HAVING count(DISTINCT cnpj_basico) >= ${MINIMO_DE_EMPRESAS_DO_CONTADOR};
CREATE TABLE base AS
  SELECT c.*, e.razao, e.natureza, e.porte AS codigo_porte, coalesce(s.mei, false) AS mei,
    CASE WHEN k1.telefone IS NULL THEN c.t1 END AS a,
    CASE WHEN k2.telefone IS NULL THEN c.t2 END AS b
  FROM candidatos c
  JOIN (SELECT DISTINCT ON (cnpj_basico) * FROM empresas_rf) e USING (cnpj_basico)
  LEFT JOIN (SELECT cnpj_basico, bool_or(mei) AS mei FROM simples_rf GROUP BY ALL) s USING (cnpj_basico)
  LEFT JOIN contadores k1 ON k1.telefone = c.t1
  LEFT JOIN contadores k2 ON k2.telefone = c.t2
  WHERE rf_natureza_empresarial(e.natureza);
CREATE TABLE recorte AS
  SELECT upper(cnpj_basico || ordem || dv) AS cnpj,
    nullif(trim(fantasia), '') AS nome_fantasia,
    coalesce(rf_razao_social(razao, natureza), '') AS razao_social,
    rf_primeiro_nome(razao, natureza) AS primeiro_nome_titular,
    cnae, municipio, nullif(trim(bairro), '') AS bairro,
    rf_epoch_ms(inicio) AS aberta_em,
    rf_telefone_1(a, b) AS telefone_1, rf_telefone_2(a, b) AS telefone_2,
    rf_celular(rf_telefone_1(a, b)) OR rf_celular(rf_telefone_2(a, b)) AS tem_celular,
    rf_porte(codigo_porte, mei) AS porte, natureza, mei, uf, inicio
  FROM base WHERE rf_telefone_1(a, b) IS NOT NULL;
CREATE TABLE municipios_final AS
  SELECT m.codigo, m.nome, u.uf FROM municipios_rf m
  JOIN (SELECT municipio, arg_max(uf, n) AS uf FROM (SELECT municipio, uf, sum(n) AS n FROM municipio_uf GROUP BY ALL) GROUP BY ALL) u
    ON u.municipio = m.codigo
  WHERE u.uf IS NOT NULL AND u.uf <> 'EX';
${exportar(`SELECT ${COLUNAS.empresas.join(', ')} FROM recorte ORDER BY municipio, cnae, tem_celular DESC, aberta_em DESC`, 'producao.jsonl')}
${exportar(`SELECT ${COLUNAS.empresas.join(', ')} FROM recorte WHERE uf = '${UF_DE_DEV}' AND inicio >= ${CORTE_DE_DEV_SQL} ORDER BY municipio, cnae, tem_celular DESC, aberta_em DESC`, 'dev.jsonl')}
${exportar('SELECT codigo, nome, uf FROM municipios_final ORDER BY codigo', 'municipios.jsonl')}
${exportar('SELECT codigo, descricao FROM cnaes_rf ORDER BY codigo', 'cnaes.jsonl')}
${exportar(
  `SELECT
    (SELECT count(*) FROM telefones_ativos) AS telefones_ativos,
    (SELECT count(*) FROM contadores) AS telefones_de_contador_na_base,
    (SELECT count(*) FROM candidatos) AS candidatos,
    (SELECT count(*) FROM base) AS com_natureza_empresarial,
    (SELECT count(*) FROM recorte) AS producao,
    (SELECT count(*) FROM recorte WHERE uf = '${UF_DE_DEV}' AND inicio >= ${CORTE_DE_DEV_SQL}) AS dev,
    (SELECT count(DISTINCT t) FROM (SELECT t1 AS t FROM base WHERE a IS NULL UNION ALL SELECT t2 FROM base WHERE b IS NULL) WHERE t IS NOT NULL) AS contadores_producao,
    (SELECT count(DISTINCT t) FROM (SELECT t1 AS t FROM base WHERE a IS NULL AND uf = '${UF_DE_DEV}' AND inicio >= ${CORTE_DE_DEV_SQL} UNION ALL SELECT t2 FROM base WHERE b IS NULL AND uf = '${UF_DE_DEV}' AND inicio >= ${CORTE_DE_DEV_SQL}) WHERE t IS NOT NULL) AS contadores_dev,
    (SELECT coalesce(sum(linhas), 0) FROM rejeitadas) AS linhas_rejeitadas`,
  'numeros.jsonl',
)}
`

// ---------------------------------------------------------------------------------------------
// Pedaços de SQL para o D1
// ---------------------------------------------------------------------------------------------

export interface Pedaco {
  arquivo: string
  tabela: TabelaDaCarga
  linhas: number
  bytesDoSql: number
  bytesComprimidos: number
  sha256: string
}

async function* linhasJson(arquivo: string): AsyncGenerator<Record<string, Valor>> {
  const leitor = createInterface({
    input: createReadStream(arquivo, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  })
  for await (const linha of leitor) if (linha.trim()) yield JSON.parse(linha)
}

/** Grava as linhas em arquivos `.sql.gz` de até `LINHAS_POR_PEDACO` linhas, para a tabela `_nova`. */
async function gerarPedacos(
  linhas: AsyncIterable<Valor[]>,
  tabela: TabelaDaCarga,
  pasta: string,
): Promise<Pedaco[]> {
  const pedacos: Pedaco[] = []
  let atual: { texto: string[]; linhas: number; bytes: number } = { texto: [], linhas: 0, bytes: 0 }
  let acumulador = new AcumuladorDeInserts(`${tabela}_nova`, COLUNAS[tabela])
  const guardar = (instrucao: string | null) => {
    if (!instrucao) return
    atual.texto.push(instrucao)
    atual.bytes += Buffer.byteLength(instrucao) + 1
  }
  const fecharPedaco = async () => {
    guardar(acumulador.fechar())
    if (!atual.linhas) return
    const arquivo = `${tabela}-${String(pedacos.length + 1).padStart(4, '0')}.sql.gz`
    const destino = join(pasta, arquivo)
    await pipeline(
      Readable.from([`${atual.texto.join('\n')}\n`]),
      createGzip({ level: 9 }),
      createWriteStream(destino),
    )
    const conteudo = readFileSync(destino)
    pedacos.push({
      arquivo,
      tabela,
      linhas: atual.linhas,
      bytesDoSql: atual.bytes,
      bytesComprimidos: conteudo.length,
      sha256: createHash('sha256').update(conteudo).digest('hex'),
    })
    atual = { texto: [], linhas: 0, bytes: 0 }
    acumulador = new AcumuladorDeInserts(`${tabela}_nova`, COLUNAS[tabela])
  }
  for await (const linha of linhas) {
    guardar(acumulador.acrescentar(linha))
    atual.linhas++
    if (atual.linhas >= LINHAS_POR_PEDACO) await fecharPedaco()
  }
  await fecharPedaco()
  return pedacos
}

async function* empresasDe(arquivo: string): AsyncGenerator<Valor[]> {
  for await (const e of linhasJson(arquivo)) yield COLUNAS.empresas.map((c) => e[c] ?? null)
}

// ---------------------------------------------------------------------------------------------
// Municípios: nome com acentos pelo IBGE (a Receita publica em maiúsculas, sem acento)
// ---------------------------------------------------------------------------------------------

async function nomesDoIbge(): Promise<Map<string, string>> {
  const nomes = new Map<string, string>()
  try {
    const resposta = await fetch(
      'https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado',
    )
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
    for (const m of (await resposta.json()) as Record<string, string>[]) {
      nomes.set(`${m['UF-sigla']}|${chaveDoNome(m['municipio-nome'])}`, m['municipio-nome'])
    }
  } catch (erro) {
    log(`IBGE indisponível (${(erro as Error).message}): os nomes saem sem acento.`)
  }
  return nomes
}

const chaveDoNome = (nome: string) => nomeNormalizado(nome).replace(/[^a-z0-9]/g, '')

async function* municipiosDe(
  arquivo: string,
  ibge: Map<string, string>,
  contagem: { comIbge: number; semIbge: number },
) {
  for await (const m of linhasJson(arquivo)) {
    const doIbge = ibge.get(`${m.uf}|${chaveDoNome(String(m.nome))}`)
    if (doIbge) contagem.comIbge++
    else contagem.semIbge++
    const nome = doIbge ?? nomeParaExibir(String(m.nome))
    yield [m.codigo, nome, m.uf, nomeNormalizado(nome)] as Valor[]
  }
}

async function* cnaesDe(arquivo: string) {
  for await (const c of linhasJson(arquivo)) yield [c.codigo, c.descricao] as Valor[]
}

// ---------------------------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------------------------

async function principal() {
  mkdirSync(PASTA, { recursive: true })
  rmSync(SAIDA, { recursive: true, force: true })
  if (existsSync(BANCO)) rmSync(BANCO)
  rmSync(join(PASTA, 'duckdb-tmp'), { recursive: true, force: true })

  const itens = ZIPS ? zipsLocais(ZIPS) : await listarMes()
  const situacao = situacaoDoMes(itens, Date.now())
  if (!situacao.completo && !ZIPS)
    throw new Error(`O mês ${MES} não está completo na Receita: ${situacao.motivo}`)
  const arquivos = arquivosDaCarga(itens)
  medicoes.bytesBaixados = arquivos.reduce((s, a) => s + (a.tamanho ?? 0), 0)
  log(
    `${arquivos.length} ZIPs a ler (${(medicoes.bytesBaixados / 1e9).toFixed(2)} GB). Referência: ${REFERENCIA}.`,
  )

  await duckdb(INICIO_SQL)
  let tempoDeDownload = 0
  const baixarMedindo = async (item: ItemDoWebdav) => {
    const t = Date.now()
    const caminho = ZIPS ? join(ZIPS, item.nome) : await baixar(item)
    tempoDeDownload += Date.now() - t
    return caminho
  }
  // Baixa o próximo enquanto o DuckDB lê o atual: no máximo dois ZIPs no disco.
  let proximo = baixarMedindo(arquivos[0])
  for (let i = 0; i < arquivos.length; i++) {
    const caminho = await proximo
    if (i + 1 < arquivos.length) proximo = baixarMedindo(arquivos[i + 1])
    const t = Date.now()
    await duckdb(sqlDoArquivo(arquivos[i].nome), caminho)
    if (!ZIPS) rmSync(caminho, { force: true })
    log(`${arquivos[i].nome} lido em ${((Date.now() - t) / 1000).toFixed(0)} s.`)
  }
  medicoes.segundosDeDownloadEmParalelo = Math.round(tempoDeDownload / 1000)

  const t = Date.now()
  await duckdb(FINAL_SQL)
  medicoes.segundosDoRecorteFinal = Math.round((Date.now() - t) / 1000)
  const [numeros] = await Array.fromAsync(linhasJson(join(PASTA, 'numeros.jsonl')))
  log(`Recorte: ${JSON.stringify(numeros)}`)

  const ibge = await nomesDoIbge()
  for (const alvo of ['producao', 'dev'] as const) {
    const pasta = join(SAIDA, alvo)
    mkdirSync(pasta, { recursive: true })
    const contagem = { comIbge: 0, semIbge: 0 }
    const pedacos = [
      ...(await gerarPedacos(empresasDe(join(PASTA, `${alvo}.jsonl`)), 'empresas', pasta)),
      ...(await gerarPedacos(
        municipiosDe(join(PASTA, 'municipios.jsonl'), ibge, contagem),
        'municipios',
        pasta,
      )),
      ...(await gerarPedacos(cnaesDe(join(PASTA, 'cnaes.jsonl')), 'cnaes', pasta)),
    ]
    const total = (tabela: TabelaDaCarga) =>
      pedacos.filter((p) => p.tabela === tabela).reduce((s, p) => s + p.linhas, 0)
    const manifesto = {
      mes: MES,
      alvo,
      referencia: REFERENCIA,
      geradoEm: Date.now(),
      totalDeEmpresas: total('empresas'),
      telefonesDeContadorRemovidos: Number(
        numeros[alvo === 'producao' ? 'contadores_producao' : 'contadores_dev'],
      ),
      totalDeMunicipios: total('municipios'),
      totalDeCnaes: total('cnaes'),
      municipiosComNomeDoIbge: contagem.comIbge,
      municipiosSemNomeDoIbge: contagem.semIbge,
      bytesDoSql: pedacos.reduce((s, p) => s + p.bytesDoSql, 0),
      bytesComprimidos: pedacos.reduce((s, p) => s + p.bytesComprimidos, 0),
      numeros,
      medicoes: { ...medicoes, segundosTotais: Math.round((Date.now() - inicio) / 1000) },
      pedacos,
    }
    if (manifesto.totalDeEmpresas !== Number(numeros[alvo])) {
      throw new Error(
        `O recorte de ${alvo} tem ${numeros[alvo]} empresas, mas os pedaços somam ${manifesto.totalDeEmpresas}.`,
      )
    }
    writeFileSync(join(pasta, 'manifesto.json'), JSON.stringify(manifesto, null, 2))
    log(
      `${alvo}: ${manifesto.totalDeEmpresas} empresas em ${pedacos.length} pedaços; SQL ${(manifesto.bytesDoSql / 1e6).toFixed(0)} MB, comprimido ${(manifesto.bytesComprimidos / 1e6).toFixed(0)} MB.`,
    )
  }
  rmSync(BANCO, { force: true })
  log('Processamento concluído.')
}

principal().catch((erro) => {
  console.error(`Falha no processamento: ${(erro as Error).message}`)
  process.exit(1)
})
