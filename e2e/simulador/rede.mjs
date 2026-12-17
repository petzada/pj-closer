// Rede simulada do teste de fumaça. Entra no `next start` por `NODE_OPTIONS=--import` (ver
// `playwright.config.ts`) e troca o `fetch` global do processo por um que responde sozinho às
// APIs externas que a interface chama:
//
// - Google (login): troca do código pelo token, com um `id_token` da conta de teste;
// - WhatsMiau: criar conexão, avisos, QR code, estado da conexão, verificação de números e envio;
// - Google Maps (Text Search): três empresas de teste;
// - Anthropic: o texto do perfil de oferta.
//
// Nada sai para a internet: qualquer outro endereço externo recebe 503 (só as fontes do Google
// passam, como fora do teste). O teste conversa com o simulador por arquivos em
// `PJ_CLOSER_E2E_DIR`: `estado.json` (semente dos números e estado da conexão, escrito pelo teste) e
// `envios.jsonl` (o que a interface mandou pelo WhatsApp, lido pelo teste).
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const PASTA = process.env.PJ_CLOSER_E2E_DIR
const fetchOriginal = globalThis.fetch

/** Hosts externos que seguem para a rede de verdade: só as fontes do `next/font/google`. */
const LIBERADOS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])

const PERFIL_DE_OFERTA =
  'Ana, da Exemplo Web, cria sites institucionais para negócios locais, como barbearias e salões de beleza. ' +
  'O site mostra endereço, horários, serviços e um botão para chamar no WhatsApp. ' +
  'Os projetos começam a partir de R$ 800, e o valor final depende do que a empresa precisa.'

/** Uma imagem PNG de 1x1, só para o QR code ter o que mostrar. */
const PNG_MINIMO =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

function lerEstado() {
  try {
    return JSON.parse(readFileSync(join(PASTA, 'estado.json'), 'utf8'))
  } catch {
    return { semente: '0000000', conexao: 'fechada' }
  }
}

function registrarEnvio(envio) {
  mkdirSync(PASTA, { recursive: true })
  appendFileSync(join(PASTA, 'envios.jsonl'), `${JSON.stringify(envio)}\n`)
}

/** Telefones de teste a partir da semente: `55119<semente><final>` (celular de São Paulo). */
export function telefoneDeTeste(semente, final) {
  return `55119${semente}${final}`
}

function internacional(digitos) {
  const local = digitos.slice(2)
  return `+55 ${local.slice(0, 2)} ${local.slice(2, 7)}-${local.slice(7)}`
}

function json(corpo, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function base64url(objeto) {
  return Buffer.from(JSON.stringify(objeto)).toString('base64url')
}

async function corpoDe(init, pedido) {
  const bruto = init?.body ?? (pedido ? await pedido.clone().text() : null)
  if (typeof bruto !== 'string') return {}
  try {
    return JSON.parse(bruto)
  } catch {
    return Object.fromEntries(new URLSearchParams(bruto))
  }
}

function google(url) {
  if (url.pathname !== '/token') return json({ error: 'não simulado' }, 404)
  const { semente } = lerEstado()
  const agora = Math.floor(Date.now() / 1000)
  const idToken = [
    base64url({ alg: 'RS256', typ: 'JWT' }),
    base64url({
      iss: 'https://accounts.google.com',
      aud: 'e2e',
      sub: `e2e-${semente}`,
      email: `fundador.e2e.${semente}@pj-closer.test`,
      email_verified: true,
      name: 'Fundador de Teste',
      iat: agora,
      exp: agora + 3600,
    }),
    'assinatura-de-teste',
  ].join('.')
  return json({
    access_token: `token-${semente}`,
    expires_in: 3600,
    token_type: 'Bearer',
    scope: 'openid email profile',
    id_token: idToken,
  })
}

async function whatsmiau(url, metodo, corpo) {
  const estado = lerEstado()
  const [, , acao, recurso, instancia] = url.pathname.split('/')
  const caminho = `${acao}/${recurso}`
  switch (caminho) {
    case 'instance/create':
    case 'webhook/set':
      return json({ ok: true })
    case 'instance/connectionState': {
      const aberta = estado.conexao === 'aberta'
      return json({
        id: instancia,
        instance: { instanceName: instancia, state: aberta ? 'open' : 'close' },
        state: aberta ? 'open' : 'close',
      })
    }
    case 'instance/connect':
      return estado.conexao === 'aberta'
        ? json({ connected: true, message: 'already connected' })
        : json({
            base64: `data:image/png;base64,${PNG_MINIMO}`,
            // Com `?number=`, o WhatsMiau devolve também o código de pareamento.
            ...(url.searchParams.get('number') ? { pairingCode: 'E2E2-C0D3' } : {}),
          })
    case 'chat/whatsappNumbers':
      // Todos os números de teste têm WhatsApp.
      return json(
        (corpo.numbers ?? []).map((numero) => ({
          exists: true,
          jid: `${numero}@s.whatsapp.net`,
          number: numero,
        })),
      )
    case 'chat/sendPresence':
      return json({ ok: true })
    case 'message/sendText': {
      const id = `E2E${Date.now()}${Math.floor(Math.random() * 1000)}`
      registrarEnvio({ instancia, para: corpo.number, texto: corpo.text })
      return json({
        key: { fromMe: true, id, remoteJid: `${corpo.number}@s.whatsapp.net` },
        status: 'sent',
      })
    }
    case 'instance/delete':
      return json({ ok: true })
    default:
      return json({ error: `rota do WhatsMiau não simulada: ${metodo} ${url.pathname}` }, 404)
  }
}

function maps() {
  const { semente } = lerEstado()
  const lugar = (final, nome, avaliacoes, site) => ({
    id: `e2e-${semente}-${final}`,
    displayName: { text: nome },
    primaryTypeDisplayName: { text: 'Barbearia' },
    businessStatus: 'OPERATIONAL',
    internationalPhoneNumber: internacional(telefoneDeTeste(semente, final)),
    userRatingCount: avaliacoes,
    ...(site ? { websiteUri: site } : {}),
  })
  return json({
    places: [
      lugar(1, 'Barbearia Navalha de Ouro', 120, null),
      lugar(2, 'Salão Bela Vista', 40, null),
      lugar(3, 'Barbearia Corte Fino', 80, 'https://instagram.com/cortefino'),
    ],
  })
}

/** A IA do onboarding: a redação do perfil recebe o texto do perfil. */
function anthropic() {
  const texto = PERFIL_DE_OFERTA
  return json({
    id: 'msg_e2e',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content: [{ type: 'text', text: texto }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 80 },
  })
}

async function fetchSimulado(entrada, init) {
  const pedido = entrada instanceof Request ? entrada : null
  const url = new URL(pedido ? pedido.url : String(entrada))
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)
  if (local || LIBERADOS.has(url.hostname)) return fetchOriginal(entrada, init)

  const metodo = (init?.method ?? pedido?.method ?? 'GET').toUpperCase()
  switch (url.hostname) {
    case 'oauth2.googleapis.com':
      return google(url)
    case 'api.whatsmiau.dev':
      return whatsmiau(url, metodo, await corpoDe(init, pedido))
    case 'places.googleapis.com':
      return maps()
    case 'api.anthropic.com':
      return anthropic()
    default:
      return new Response(`rede externa bloqueada no teste de fumaça: ${url.hostname}`, {
        status: 503,
      })
  }
}

if (PASTA) globalThis.fetch = fetchSimulado
