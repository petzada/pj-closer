import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { avisoAutentico } from '../../shared/pagamento/woovi/assinatura-do-aviso'
import { lerAviso } from '../../shared/pagamento/woovi/aviso'
import { lerPaginaDeParcelas, lerRecorrencia } from '../../shared/pagamento/woovi/cliente'
import { normalizarAviso } from '../../shared/whatsapp/avisos'
import { tratar, type AmbienteDoSimulador } from './simulador'

// O simulador só vale se o PJ Closer entender o que ele manda: os testes leem as respostas e os
// avisos com o próprio código do PJ Closer (normalização do WhatsMiau, leitura e assinatura da Woovi).

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})

function ambiente() {
  const kv = new Map<string, string>()
  const recebidos: { destino: string; url: string; corpo: string; assinatura: string | null }[] = []
  const servico = (destino: string) => ({
    async fetch(pedido: Request) {
      recebidos.push({
        destino,
        url: pedido.url,
        corpo: await pedido.text(),
        assinatura: pedido.headers.get('x-webhook-signature'),
      })
      return new Response('{}', { status: 200 })
    },
  })
  const env: AmbienteDoSimulador = {
    ESTADO: {
      get: async (chave) => kv.get(chave) ?? null,
      put: async (chave, valor) => void kv.set(chave, valor),
    },
    WHATSMIAU_API_KEY: 'chave-do-whatsmiau',
    WOOVI_APP_ID: 'app-da-woovi',
    WOOVI_CHAVE_PRIVADA: privateKey,
    WOOVI_CHAVE_PUBLICA: publicKey,
    DOMINIO_DO_PAINEL: 'simulador.dev.pjcloser.com',
    MOTOR: servico('motor'),
    INTERFACE: servico('interface'),
  }
  return { env, recebidos }
}

const API = 'https://pj-closer-simulador.preencher-na-m0-2.workers.dev'
const PAINEL = 'https://simulador.dev.pjcloser.com'

function whatsmiau(env: AmbienteDoSimulador, metodo: string, caminho: string, corpo?: unknown) {
  return tratar(
    new Request(`${API}/whatsmiau/v2${caminho}`, {
      method: metodo,
      headers: { apikey: env.WHATSMIAU_API_KEY, 'content-type': 'application/json' },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    }),
    env,
  )
}

function acao(env: AmbienteDoSimulador, nome: string, campos: Record<string, string>) {
  return tratar(
    new Request(`${PAINEL}/acao/${nome}`, { method: 'POST', body: new URLSearchParams(campos) }),
    env,
  )
}

describe('WhatsMiau simulado', () => {
  it('sem a apikey certa: 401', async () => {
    const { env } = ambiente()
    const resposta = await tratar(
      new Request(`${API}/whatsmiau/v2/instance/connectionState/x`, { headers: { apikey: 'x' } }),
      env,
    )
    expect(resposta.status).toBe(401)
  })

  it('criar, conectar pelo painel, enviar e receber a resposta do lead', async () => {
    const { env, recebidos } = ambiente()
    expect(
      (await whatsmiau(env, 'POST', '/instance/create', { instanceName: 'pj-closer-a' })).status,
    ).toBe(201)
    expect(
      (await whatsmiau(env, 'POST', '/instance/create', { instanceName: 'pj-closer-a' })).status,
    ).toBe(409)
    const avisos =
      'https://pj-closer-motor-dev.preencher-na-m0-2.workers.dev/avisos/whatsmiau/segredo'
    await whatsmiau(env, 'POST', '/webhook/set/pj-closer-a', {
      webhook: { url: 'https://motor.teste/avisos/whatsmiau/anterior' },
    })
    await whatsmiau(env, 'POST', '/webhook/set/pj-closer-a', { webhook: { url: avisos } })
    expect(
      await (await whatsmiau(env, 'GET', '/instance/connect/pj-closer-a')).json(),
    ).toHaveProperty('base64')

    // Envio antes de conectar falha, como no provedor.
    expect(
      (await whatsmiau(env, 'POST', '/message/sendText/pj-closer-a', { number: '5511', text: 'x' }))
        .status,
    ).toBe(400)

    await acao(env, 'conectar', { instancia: 'pj-closer-a', numero: '5511900000001' })
    const conexao = recebidos.at(-1)!
    expect(conexao.url).toBe(avisos)
    expect(normalizarAviso(JSON.parse(conexao.corpo))).toMatchObject([
      { tipo: 'conexao', estado: 'conectada', numero: '5511900000001' },
    ])
    expect(
      await (await whatsmiau(env, 'GET', '/instance/connectionState/pj-closer-a')).json(),
    ).toMatchObject({ state: 'open' })

    const envio = await whatsmiau(env, 'POST', '/message/sendText/pj-closer-a', {
      number: '5511988887777',
      text: 'Olá, tudo bem?',
    })
    expect(await envio.json()).toMatchObject({ key: { fromMe: true } })
    expect(await (await tratar(new Request(`${PAINEL}/`), env)).text()).toContain('Olá, tudo bem?')

    await acao(env, 'responder', {
      instancia: 'pj-closer-a',
      de: '5511988887777',
      texto: 'Quanto custa?',
    })
    expect(normalizarAviso(JSON.parse(recebidos.at(-1)!.corpo))).toMatchObject([
      {
        tipo: 'mensagem_recebida',
        contato: { telefone: '5511988887777' },
        conteudo: { tipo: 'texto', texto: 'Quanto custa?' },
      },
    ])
  })

  it('todo número tem WhatsApp', async () => {
    const { env } = ambiente()
    const resposta = await whatsmiau(env, 'POST', '/chat/whatsappNumbers/x', {
      numbers: ['5511988887777'],
    })
    expect(await resposta.json()).toEqual([
      { exists: true, jid: '5511988887777@s.whatsapp.net', number: '5511988887777' },
    ])
  })
})

describe('Woovi simulada', () => {
  function woovi(env: AmbienteDoSimulador, metodo: string, caminho: string, corpo?: unknown) {
    return tratar(
      new Request(`${API}/woovi${caminho}`, {
        method: metodo,
        headers: { authorization: env.WOOVI_APP_ID, 'content-type': 'application/json' },
        ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      }),
      env,
    )
  }

  it('cria a recorrência; aprovar no painel manda avisos assinados que o PJ Closer aceita', async () => {
    const { env, recebidos } = ambiente()
    const criada = lerRecorrencia(
      await (
        await woovi(env, 'POST', '/api/v1/subscriptions', { correlationID: 'nosso-1', value: 9900 })
      ).json(),
    )
    expect(criada).toMatchObject({
      identificador: 'nosso-1',
      valorCentavos: 9900,
      autorizacao: 'CREATED',
    })
    expect(criada?.copiaECola).toBeTruthy()

    await acao(env, 'aprovar-pix', { id: criada!.id })
    const [autorizada, paga] = recebidos
    for (const aviso of [autorizada!, paga!]) {
      expect(aviso.destino).toBe('interface')
      expect(new URL(aviso.url).pathname).toBe('/api/pagamento/pix/aviso')
      expect(await avisoAutentico(aviso.corpo, aviso.assinatura, publicKey)).toBe(true)
    }
    expect(lerAviso(JSON.parse(paga!.corpo))).toMatchObject({
      acao: 'processar',
      resumo: { tipo: 'pagamento', idRecorrencia: criada!.id },
    })

    // O motor confere a parcela e a recorrência na API antes de aplicar.
    const idParcela = JSON.parse(paga!.corpo).globalID as string
    expect((await woovi(env, 'GET', `/api/v1/installments/${idParcela}`)).status).toBe(200)
    expect(
      lerRecorrencia(await (await woovi(env, 'GET', '/api/v1/subscriptions/nosso-1')).json()),
    ).toMatchObject({
      autorizacao: 'APPROVED',
    })

    // Sem o aviso, a conferência do motor lista as parcelas da recorrência.
    const listagem = await woovi(env, 'GET', `/api/v1/subscriptions/${criada!.id}/installments`)
    expect(listagem.status).toBe(200)
    expect(lerPaginaDeParcelas(await listagem.json(), criada!.id)).toMatchObject({
      parcelas: [{ id: idParcela, idDaRecorrencia: criada!.id, status: 'COMPLETED' }],
      temMais: false,
    })
  })

  it('sem o appID certo: 401; a lista de chaves públicas é aberta', async () => {
    const { env } = ambiente()
    const sem = await tratar(
      new Request(`${API}/woovi/api/v1/subscriptions`, { method: 'POST' }),
      env,
    )
    expect(sem.status).toBe(401)
    const chaves = await tratar(new Request(`${API}/woovi/api/v1/webhook/public-keys`), env)
    expect(
      atob(((await chaves.json()) as { public_keys: { key: string }[] }).public_keys[0]!.key),
    ).toBe(publicKey)
  })
})

describe('painel', () => {
  it('só no domínio próprio (atrás do Access), nunca no workers.dev', async () => {
    const { env } = ambiente()
    expect((await tratar(new Request(`${API}/`), env)).status).toBe(404)
    expect(
      (await tratar(new Request(`${API}/acao/conectar`, { method: 'POST' }), env)).status,
    ).toBe(404)
    expect((await tratar(new Request(`${PAINEL}/`), env)).status).toBe(200)
  })
})
