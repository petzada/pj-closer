// Preenche, na cópia de trabalho do CI, os marcadores dos `wrangler*.jsonc` com os recursos reais da
// Cloudflare do ambiente (dev ou produção). Uso (no CI, depois do `pnpm install`):
//   node scripts/wrangler-do-ambiente.mjs dev|producao
//
// Por que assim: o repositório é público e os IDs da conta (D1, KV, subdomínio do workers.dev) não
// entram nele nem nos logs. Os arquivos rastreados guardam só os marcadores `<preencher na M0.2>` e
// `preencher-na-m0-2`; este script acha cada recurso PELO NOME na API da Cloudflare (com o
// CLOUDFLARE_API_TOKEN do ambiente) e reescreve os três arquivos no lugar, em JSON puro (sem os
// comentários). Nada de ID fica em variável do GitHub: valor de `vars` aparece sem máscara no
// cabeçalho dos passos, e o log de um repositório público é público.
//
// No GitHub Actions, cada valor achado é mascarado (`::add-mask::`) antes de qualquer outra saída.
// Este script nunca imprime IDs.
//
// Domínio: com DOMINIO_ATIVO=sim (variável do ambiente no GitHub), as rotas `pjcloser.com`,
// `dev.pjcloser.com` e `simulador.dev.pjcloser.com` ficam. Sem ela, a zona ainda não está na conta:
// as rotas saem, a interface publica no workers.dev e o SITE_URL passa a ser esse endereço. O painel
// do simulador fica fora do ar (ele só atende no domínio próprio, protegido pelo Access).
//
// Base da Receita (D21.1): o binding RECEITA aponta para os bancos do Garimpo (`garimpo-receita` e
// `garimpo-receita-dev`), só leitura. Os nomes `pj-closer-receita*` do jsonc valem só para o D1 local
// (testes e fumaça); aqui o `migrations_dir` sai, para nenhum comando aplicar migration do PJ Closer
// no banco do Garimpo. A carga mensal continua do lado do Garimpo.
//
// Saída no GITHUB_ENV (quando existe): URL_INTERFACE, URL_SAUDE_INTERFACE e URL_SAUDE_MOTOR.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const ARQUIVOS = {
  web: 'wrangler.jsonc',
  motor: 'motor/wrangler.jsonc',
  simulador: 'simulador/wrangler.jsonc',
}

/** Nomes dos recursos por ambiente. Nomes não são segredo; os IDs saem da API. */
export const RECURSOS = {
  producao: { d1: 'pj-closer', receita: 'garimpo-receita' },
  dev: { d1: 'pj-closer-dev', receita: 'garimpo-receita-dev', kvSimulador: 'pj-closer-simulador' },
}

const MARCADOR_DE_ID = '<preencher na M0.2>'
const MARCADOR_DE_SUBDOMINIO = 'preencher-na-m0-2'

/** Lê JSONC (comentários `//` e `/* *\/` e vírgula sobrando no fim), respeitando as strings. */
export function lerJsonc(texto) {
  const semComentarios = percorrer(texto, (c, i) => {
    if (c === '/' && texto[i + 1] === '/') {
      const fim = texto.indexOf('\n', i)
      return { pular: fim === -1 ? texto.length - i : fim - i }
    }
    if (c === '/' && texto[i + 1] === '*') {
      const fim = texto.indexOf('*/', i + 2)
      return { pular: fim === -1 ? texto.length - i : fim + 2 - i }
    }
    return null
  })
  const semVirgulaSobrando = percorrer(semComentarios, (c, i) => {
    if (c !== ',') return null
    let j = i + 1
    while (j < semComentarios.length && /\s/.test(semComentarios[j])) j++
    return semComentarios[j] === '}' || semComentarios[j] === ']' ? { pular: 1 } : null
  })
  return JSON.parse(semVirgulaSobrando)
}

/** Copia o texto, deixando `fora` decidir o que pular fora das strings. */
function percorrer(texto, fora) {
  let saida = ''
  let emString = false
  for (let i = 0; i < texto.length;) {
    const c = texto[i]
    if (emString) {
      if (c === '\\') {
        saida += texto.slice(i, i + 2)
        i += 2
        continue
      }
      if (c === '"') emString = false
      saida += c
      i++
      continue
    }
    if (c === '"') {
      emString = true
      saida += c
      i++
      continue
    }
    const decisao = fora(c, i)
    if (decisao) {
      i += decisao.pular
      continue
    }
    saida += c
    i++
  }
  return saida
}

/** Troca o marcador do subdomínio em todas as strings do objeto. */
function trocarSubdominio(valor, subdominio) {
  if (typeof valor === 'string') return valor.replaceAll(MARCADOR_DE_SUBDOMINIO, subdominio)
  if (Array.isArray(valor)) return valor.map((item) => trocarSubdominio(item, subdominio))
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(
      Object.entries(valor).map(([chave, item]) => [chave, trocarSubdominio(item, subdominio)]),
    )
  }
  return valor
}

function preencherBancos(secao, ids, nomes) {
  for (const banco of secao.d1_databases ?? []) {
    if (banco.binding === 'DB') {
      banco.database_name = nomes.d1
      banco.database_id = ids.d1
    } else if (banco.binding === 'RECEITA') {
      banco.database_name = nomes.receita
      banco.database_id = ids.receita
      delete banco.migrations_dir
    }
  }
}

function semDominio(secao, nomeDoWorker, subdominio) {
  delete secao.routes
  secao.workers_dev = true
  return `https://${nomeDoWorker}.${subdominio}.workers.dev`
}

function conferirSemMarcador(rotulo, secao) {
  const texto = JSON.stringify(secao)
  if (texto.includes(MARCADOR_DE_ID) || texto.includes(MARCADOR_DE_SUBDOMINIO)) {
    throw new Error(`${rotulo}: ainda há marcador da M0.2 depois do preenchimento.`)
  }
}

/**
 * Preenche as configurações (já lidas) para o ambiente. Função pura: não lê nem escreve arquivo.
 * @param {{ web: any, motor: any, simulador: any }} configs
 * @param {{ ambiente: 'dev' | 'producao', ids: { d1: string, receita: string, kvSimulador?: string },
 *   subdominio: string, comDominio: boolean }} opcoes
 * @returns {{ configs: { web: any, motor: any, simulador?: any }, urls: { interface: string,
 *   saudeInterface: string, saudeMotor: string } }}
 */
export function preencher(configs, { ambiente, ids, subdominio, comDominio }) {
  if (ambiente !== 'dev' && ambiente !== 'producao') {
    throw new Error(`Ambiente desconhecido: ${ambiente} (use dev ou producao).`)
  }
  const nomes = RECURSOS[ambiente]
  const faltando = Object.keys(nomes).filter((chave) => !ids[chave])
  if (!subdominio) faltando.push('subdomínio do workers.dev')
  if (faltando.length > 0) throw new Error(`Valores ausentes: ${faltando.join(', ')}.`)

  const web = trocarSubdominio(structuredClone(configs.web), subdominio)
  const motor = trocarSubdominio(structuredClone(configs.motor), subdominio)

  // Na produção vale o nível de cima, e o bloco do dev sai (não sobra marcador para o wrangler ler).
  // No dev vale só `env.dev`; o nível de cima fica como está e não é usado com `--env dev`.
  const secaoWeb = ambiente === 'dev' ? web.env.dev : web
  const secaoMotor = ambiente === 'dev' ? motor.env.dev : motor
  if (ambiente === 'producao') {
    delete web.env
    delete motor.env
  }
  preencherBancos(secaoWeb, ids, nomes)
  preencherBancos(secaoMotor, ids, nomes)

  let urlInterface = secaoWeb.vars.SITE_URL
  if (!comDominio) {
    urlInterface = semDominio(secaoWeb, secaoWeb.name ?? web.name, subdominio)
    secaoWeb.vars.SITE_URL = urlInterface
    secaoMotor.vars.SITE_URL = urlInterface
  }
  conferirSemMarcador(ARQUIVOS.web, secaoWeb)
  conferirSemMarcador(ARQUIVOS.motor, secaoMotor)

  const saida = { web, motor }
  if (ambiente === 'dev') {
    const simulador = trocarSubdominio(structuredClone(configs.simulador), subdominio)
    for (const kv of simulador.kv_namespaces ?? []) {
      if (kv.binding === 'ESTADO') kv.id = ids.kvSimulador
    }
    // Sem domínio, o painel fica fora do ar (só atende em DOMINIO_DO_PAINEL); a API segue no workers.dev.
    if (!comDominio) delete simulador.routes
    conferirSemMarcador(ARQUIVOS.simulador, simulador)
    saida.simulador = simulador
  }

  const nomeDoMotor = secaoMotor.name ?? motor.name
  return {
    configs: saida,
    urls: {
      interface: urlInterface,
      saudeInterface: `${urlInterface}/api/saude`,
      saudeMotor: `https://${nomeDoMotor}.${subdominio}.workers.dev/saude`,
    },
  }
}

/** Busca os IDs pelo nome na API da Cloudflare. */
export async function buscarNaCloudflare(ambiente, { token, conta, buscar = fetch }) {
  const api = async (caminho) => {
    const resposta = await buscar(
      `https://api.cloudflare.com/client/v4/accounts/${conta}${caminho}`,
      {
        headers: { authorization: `Bearer ${token}` },
      },
    )
    const corpo = await resposta.json().catch(() => ({}))
    if (!resposta.ok || corpo.success === false) {
      const erros = (corpo.errors ?? []).map((erro) => `${erro.code} ${erro.message}`).join('; ')
      throw new Error(
        `A API da Cloudflare recusou ${caminho.split('?')[0]} (${resposta.status}${erros ? `: ${erros}` : ''}).`,
      )
    }
    return corpo
  }
  // Lista paginada até achar o item (a conta é dividida com outros projetos e passa de uma página).
  const achar = async (caminho, combina) => {
    for (let pagina = 1; ; pagina++) {
      const separador = caminho.includes('?') ? '&' : '?'
      const corpo = await api(`${caminho}${separador}per_page=100&page=${pagina}`)
      const lista = corpo.result ?? []
      const item = lista.find(combina)
      if (item) return item
      const total = corpo.result_info?.total_pages
      if (lista.length === 0 || (total ? pagina >= total : lista.length < 100)) return undefined
    }
  }
  const idDoD1 = async (nome) => {
    const banco = await achar(
      `/d1/database?name=${encodeURIComponent(nome)}`,
      (item) => item.name === nome,
    )
    if (!banco) throw new Error(`Banco D1 "${nome}" não existe na conta.`)
    return banco.uuid
  }
  const nomes = RECURSOS[ambiente]
  const ids = { d1: await idDoD1(nomes.d1), receita: await idDoD1(nomes.receita) }
  if (nomes.kvSimulador) {
    const kv = await achar('/storage/kv/namespaces', (item) => item.title === nomes.kvSimulador)
    if (!kv) throw new Error(`Namespace KV "${nomes.kvSimulador}" não existe na conta.`)
    ids.kvSimulador = kv.id
  }
  const { subdomain: subdominio } = (await api('/workers/subdomain')).result
  return { ids, subdominio }
}

async function principal() {
  const ambiente = process.argv[2]
  if (ambiente !== 'dev' && ambiente !== 'producao') {
    console.error('Uso: node scripts/wrangler-do-ambiente.mjs dev|producao')
    process.exit(1)
  }
  const faltando = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].filter(
    (nome) => !process.env[nome],
  )
  if (faltando.length > 0) {
    console.error(
      `::error::Segredos ausentes no ambiente ${ambiente} do GitHub: ${faltando.join(', ')} (ver docs/deploy.md).`,
    )
    process.exit(1)
  }
  const noGitHub = process.env.GITHUB_ACTIONS === 'true'
  const { ids, subdominio } = await buscarNaCloudflare(ambiente, {
    token: process.env.CLOUDFLARE_API_TOKEN,
    conta: process.env.CLOUDFLARE_ACCOUNT_ID,
  })
  if (noGitHub) {
    for (const valor of [...Object.values(ids), subdominio]) console.log(`::add-mask::${valor}`)
  }

  const comDominio = process.env.DOMINIO_ATIVO === 'sim'
  if (!comDominio) {
    console.log(
      `${noGitHub ? '::warning::' : ''}DOMINIO_ATIVO diferente de "sim": publicando sem as rotas do domínio (workers.dev).`,
    )
  }
  const lidas = Object.fromEntries(
    Object.entries(ARQUIVOS).map(([chave, arquivo]) => [
      chave,
      lerJsonc(readFileSync(arquivo, 'utf8')),
    ]),
  )
  const { configs, urls } = preencher(lidas, { ambiente, ids, subdominio, comDominio })
  for (const [chave, config] of Object.entries(configs)) {
    writeFileSync(ARQUIVOS[chave], `${JSON.stringify(config, null, 2)}\n`, 'utf8')
    console.log(`preenchido ${ARQUIVOS[chave]} (${ambiente})`)
  }
  if (process.env.GITHUB_ENV) {
    appendFileSync(
      process.env.GITHUB_ENV,
      [
        `URL_INTERFACE=${urls.interface}`,
        `URL_SAUDE_INTERFACE=${urls.saudeInterface}`,
        `URL_SAUDE_MOTOR=${urls.saudeMotor}`,
        '',
      ].join('\n'),
    )
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  principal().catch((erro) => {
    console.error(`${process.env.GITHUB_ACTIONS === 'true' ? '::error::' : ''}${erro.message}`)
    process.exit(1)
  })
}
