import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ARQUIVOS, buscarNaCloudflare, lerJsonc, preencher } from './wrangler-do-ambiente.mjs'

// Valores de mentira: os de verdade só existem na Cloudflare e nunca entram no repositório.
const IDS = { d1: 'id-do-d1', receita: 'id-da-receita', kvSimulador: 'id-do-kv' }
const SUB = 'conta-ficticia'
const lidas = () =>
  Object.fromEntries(
    Object.entries(ARQUIVOS).map(([chave, arquivo]) => [
      chave,
      lerJsonc(readFileSync(arquivo, 'utf8')),
    ]),
  )
const receita = (secao) => secao.d1_databases.find((banco) => banco.binding === 'RECEITA')
const principal = (secao) => secao.d1_databases.find((banco) => banco.binding === 'DB')

describe('lerJsonc', () => {
  it('tira comentários e vírgulas sobrando, sem mexer nas strings', () => {
    const texto = `{
      // comentário
      "url": "https://exemplo.com//caminho", /* outro */
      "lista": [1, 2,],
      "texto": "vírgula, } e // dentro",
    }`
    expect(lerJsonc(texto)).toEqual({
      url: 'https://exemplo.com//caminho',
      lista: [1, 2],
      texto: 'vírgula, } e // dentro',
    })
  })

  it('lê os três wrangler.jsonc do repositório', () => {
    const { web, motor, simulador } = lidas()
    expect(web.name).toBe('pj-closer-web')
    expect(motor.name).toBe('pj-closer-motor')
    expect(simulador.name).toBe('pj-closer-simulador')
  })
})

describe('preencher', () => {
  it('produção: nível de cima com os IDs, Receita do Garimpo sem migrations e sem o bloco do dev', () => {
    const { configs, urls } = preencher(lidas(), {
      ambiente: 'producao',
      ids: IDS,
      subdominio: SUB,
      comDominio: true,
    })
    expect(principal(configs.web)).toMatchObject({
      database_name: 'pj-closer',
      database_id: 'id-do-d1',
    })
    expect(principal(configs.motor)).toMatchObject({
      database_name: 'pj-closer',
      database_id: 'id-do-d1',
    })
    expect(receita(configs.web)).toEqual({
      binding: 'RECEITA',
      database_name: 'garimpo-receita',
      database_id: 'id-da-receita',
    })
    expect(configs.web.env).toBeUndefined()
    expect(configs.motor.env).toBeUndefined()
    expect(configs.simulador).toBeUndefined()
    expect(configs.web.routes).toEqual([{ pattern: 'pjcloser.com', custom_domain: true }])
    expect(configs.motor.vars.MOTOR_URL).toBe(`https://pj-closer-motor.${SUB}.workers.dev`)
    expect(urls).toEqual({
      interface: 'https://pjcloser.com',
      saudeInterface: 'https://pjcloser.com/api/saude',
      saudeMotor: `https://pj-closer-motor.${SUB}.workers.dev/saude`,
    })
  })

  it('dev sem domínio: workers.dev, sem rotas, SITE_URL no workers.dev e simulador preenchido', () => {
    const { configs, urls } = preencher(lidas(), {
      ambiente: 'dev',
      ids: IDS,
      subdominio: SUB,
      comDominio: false,
    })
    const web = configs.web.env.dev
    const motor = configs.motor.env.dev
    expect(principal(web)).toMatchObject({
      database_name: 'pj-closer-dev',
      database_id: 'id-do-d1',
    })
    expect(receita(web)).toEqual({
      binding: 'RECEITA',
      database_name: 'garimpo-receita-dev',
      database_id: 'id-da-receita',
    })
    expect(web.routes).toBeUndefined()
    expect(web.workers_dev).toBe(true)
    const site = `https://pj-closer-web-dev.${SUB}.workers.dev`
    expect(web.vars.SITE_URL).toBe(site)
    expect(motor.vars.SITE_URL).toBe(site)
    expect(motor.vars.WHATSMIAU_BASE_URL).toBe(
      `https://pj-closer-simulador.${SUB}.workers.dev/whatsmiau`,
    )
    expect(configs.simulador.kv_namespaces).toEqual([{ binding: 'ESTADO', id: 'id-do-kv' }])
    expect(configs.simulador.routes).toBeUndefined()
    expect(urls.saudeInterface).toBe(`${site}/api/saude`)
    expect(urls.saudeMotor).toBe(`https://pj-closer-motor-dev.${SUB}.workers.dev/saude`)
  })

  it('dev com domínio mantém as rotas e o SITE_URL', () => {
    const { configs } = preencher(lidas(), {
      ambiente: 'dev',
      ids: IDS,
      subdominio: SUB,
      comDominio: true,
    })
    expect(configs.web.env.dev.routes).toEqual([
      { pattern: 'dev.pjcloser.com', custom_domain: true },
    ])
    expect(configs.web.env.dev.vars.SITE_URL).toBe('https://dev.pjcloser.com')
    expect(configs.simulador.routes).toEqual([
      { pattern: 'simulador.dev.pjcloser.com', custom_domain: true },
    ])
  })

  it('falha com valor ausente', () => {
    expect(() =>
      preencher(lidas(), {
        ambiente: 'dev',
        ids: { d1: 'x', receita: 'y' },
        subdominio: '',
        comDominio: true,
      }),
    ).toThrow('Valores ausentes: kvSimulador, subdomínio do workers.dev.')
  })

  it('não muda os objetos lidos', () => {
    const configs = lidas()
    const antes = JSON.stringify(configs)
    preencher(configs, { ambiente: 'producao', ids: IDS, subdominio: SUB, comDominio: false })
    expect(JSON.stringify(configs)).toBe(antes)
  })
})

describe('buscarNaCloudflare', () => {
  // Páginas de mentira: o KV certo só aparece na segunda página.
  const respostas = {
    '/d1/database?name=pj-closer-dev': [[{ name: 'pj-closer-dev', uuid: 'id-do-d1' }]],
    '/d1/database?name=garimpo-receita-dev': [
      [
        { name: 'garimpo-receita-dev-velho', uuid: 'outro' },
        { name: 'garimpo-receita-dev', uuid: 'id-da-receita' },
      ],
    ],
    '/storage/kv/namespaces': [
      [{ title: 'outro-projeto', id: 'outro' }],
      [{ title: 'pj-closer-simulador', id: 'id-do-kv' }],
    ],
  }
  const buscar = async (url) => {
    const endereco = new URL(url)
    const caminho = endereco.pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '')
    if (caminho === '/workers/subdomain') {
      return new Response(JSON.stringify({ success: true, result: { subdomain: SUB } }))
    }
    const nome = endereco.searchParams.get('name')
    const paginas = respostas[nome ? `${caminho}?name=${nome}` : caminho]
    if (!paginas) return new Response(JSON.stringify({ success: false }), { status: 404 })
    const pagina = Number(endereco.searchParams.get('page'))
    return new Response(
      JSON.stringify({
        success: true,
        result: paginas[pagina - 1] ?? [],
        result_info: { page: pagina, total_pages: paginas.length },
      }),
    )
  }

  it('acha cada recurso pelo nome exato', async () => {
    expect(await buscarNaCloudflare('dev', { token: 't', conta: 'c', buscar })).toEqual({
      ids: IDS,
      subdominio: SUB,
    })
  })

  it('falha com mensagem clara quando o recurso não existe', async () => {
    await expect(
      buscarNaCloudflare('producao', { token: 't', conta: 'c', buscar }),
    ).rejects.toThrow('A API da Cloudflare recusou /d1/database (404).')
  })
})
