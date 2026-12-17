// Simulador do ambiente de desenvolvimento (docs/prd.md, seção 14): responde no lugar do
// WhatsMiau e da Woovi, para o dev nunca mandar WhatsApp nem cobrar ninguém de verdade.
//
// - `/whatsmiau/v2/...`: as rotas que `shared/whatsapp/whatsmiau.ts` chama, com o header `apikey`.
//   Nada sai: o envio só fica registrado. Conexão e resposta do lead são disparadas pelo painel,
//   que manda ao motor os mesmos avisos (`connection.update`, `messages.upsert`) do WhatsMiau.
// - `/woovi/api/v1/...`: as rotas de `shared/pagamento/woovi/cliente.ts`, com o header
//   `Authorization` igual ao `WOOVI_APP_ID` do dev. Aprovar o Pix no painel manda à interface os
//   avisos assinados (`PIX_AUTOMATIC_APPROVED` e `PIX_AUTOMATIC_COBR_COMPLETED`) com a chave
//   privada do simulador; a pública é o `WOOVI_WEBHOOK_PUBLIC_KEY` do dev.
// - `/`: painel, só no domínio próprio (atrás do Cloudflare Access), nunca no `workers.dev`.
//
// Estado no KV (sem Durable Objects): pequeno, só de teste, e sem garantia de ordem entre pedidos
// simultâneos, o que basta para o dev.

export interface KvSimples {
  get(chave: string): Promise<string | null>
  put(chave: string, valor: string): Promise<void>
}

export interface AmbienteDoSimulador {
  ESTADO: KvSimples
  /** O mesmo `WHATSMIAU_API_KEY` do dev. */
  WHATSMIAU_API_KEY: string
  /** O mesmo `WOOVI_APP_ID` do dev. */
  WOOVI_APP_ID: string
  /** Chave privada RSA (PKCS#8, PEM) que assina os avisos da Woovi. */
  WOOVI_CHAVE_PRIVADA: string
  /** Chave pública correspondente (PEM), servida em `/woovi/api/v1/webhook/public-keys`. */
  WOOVI_CHAVE_PUBLICA: string
  /** Domínio do painel (atrás do Cloudflare Access). */
  DOMINIO_DO_PAINEL: string
  /** Interface do dev, por service binding (não passa pelo Access). */
  INTERFACE: { fetch(pedido: Request): Promise<Response> }
  /** Motor do dev, por service binding. */
  MOTOR: { fetch(pedido: Request): Promise<Response> }
}

export interface Instancia {
  nome: string
  estado: 'open' | 'close'
  /** URL de avisos que o motor configurou (`/webhook/set`). */
  avisos: string | null
  numero: string | null
}

export interface Envio {
  id: string
  instancia: string
  para: string
  texto: string
  em: number
}

export interface Assinatura {
  globalID: string
  correlationID: string | null
  value: number
  status: 'ACTIVE' | 'INACTIVE'
  autorizacao: 'CREATED' | 'APPROVED' | 'REJECTED' | 'CANCELED'
  parcela: string | null
}

interface Estado {
  instancias: Record<string, Instancia>
  envios: Envio[]
  assinaturas: Record<string, Assinatura>
}

const CHAVE_DO_ESTADO = 'estado'
const ENVIOS_GUARDADOS = 100
/** PNG de 1x1: o QR code do dev não é lido por ninguém. */
const PNG_MINIMO =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

async function lerEstado(kv: KvSimples): Promise<Estado> {
  const bruto = await kv.get(CHAVE_DO_ESTADO)
  const vazio: Estado = { instancias: {}, envios: [], assinaturas: {} }
  if (!bruto) return vazio
  try {
    return { ...vazio, ...(JSON.parse(bruto) as Partial<Estado>) }
  } catch {
    return vazio
  }
}

async function gravarEstado(kv: KvSimples, estado: Estado): Promise<void> {
  estado.envios = estado.envios.slice(-ENVIOS_GUARDADOS)
  await kv.put(CHAVE_DO_ESTADO, JSON.stringify(estado))
}

const json = (corpo: unknown, status = 200) => Response.json(corpo, { status })

async function corpoJson(pedido: Request): Promise<Record<string, unknown>> {
  try {
    const corpo = (await pedido.json()) as unknown
    return corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Compara segredos sem atalho por posição. */
function mesmoSegredo(a: string | null, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let diferenca = 0
  for (let i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diferenca === 0
}

// ---------------------------------------------------------------------------------------------
// WhatsMiau
// ---------------------------------------------------------------------------------------------

export async function whatsmiau(
  pedido: Request,
  caminho: string,
  env: AmbienteDoSimulador,
): Promise<Response> {
  if (!mesmoSegredo(pedido.headers.get('apikey'), env.WHATSMIAU_API_KEY)) {
    return json({ error: 'apikey inválida' }, 401)
  }
  // `/v2/<recurso>/<acao>[/<instancia>]`
  const [, versao, recurso, acao, nome] = caminho.split('/')
  if (versao !== 'v2') return json({ error: 'só a v2 é simulada' }, 404)
  const rota = `${pedido.method} ${recurso}/${acao}`
  const instancia = nome ? decodeURIComponent(nome) : null
  const estado = await lerEstado(env.ESTADO)
  const corpo = pedido.method === 'GET' ? {} : await corpoJson(pedido)

  switch (rota) {
    case 'POST instance/create': {
      const novo = String(corpo.instanceName ?? '')
      if (!novo) return json({ error: 'instanceName vazio' }, 400)
      if (estado.instancias[novo]) return json({ error: 'instance already exists' }, 409)
      estado.instancias[novo] = { nome: novo, estado: 'close', avisos: null, numero: null }
      await gravarEstado(env.ESTADO, estado)
      return json({ instance: { instanceName: novo, status: 'created' } }, 201)
    }
    case 'POST webhook/set': {
      const atual = instancia ? estado.instancias[instancia] : undefined
      if (!atual) return json({ error: 'instance not found' }, 404)
      const webhook = (corpo.webhook ?? {}) as Record<string, unknown>
      atual.avisos = typeof webhook.url === 'string' ? webhook.url : null
      await gravarEstado(env.ESTADO, estado)
      return json({ ok: true })
    }
    case 'PUT instance/update':
      return instancia && estado.instancias[instancia]
        ? json({ ok: true })
        : json({ error: 'instance not found' }, 404)
    case 'GET instance/connect': {
      const atual = instancia ? estado.instancias[instancia] : undefined
      if (!atual) return json({ error: 'instance not found' }, 404)
      return atual.estado === 'open'
        ? json({ connected: true, message: 'already connected' })
        : json({
            base64: `data:image/png;base64,${PNG_MINIMO}`,
            // Com `?number=`, o WhatsMiau devolve também o código de pareamento.
            ...(new URL(pedido.url).searchParams.get('number') ? { pairingCode: 'S1MU-L4D0' } : {}),
          })
    }
    case 'GET instance/connectionState': {
      const atual = instancia ? estado.instancias[instancia] : undefined
      if (!atual) return json({ error: 'instance not found' }, 404)
      return json({
        id: atual.nome,
        instance: { instanceName: atual.nome, state: atual.estado },
        state: atual.estado,
      })
    }
    case 'DELETE instance/delete': {
      if (!instancia || !estado.instancias[instancia]) {
        return json({ error: 'instance not found' }, 404)
      }
      delete estado.instancias[instancia]
      await gravarEstado(env.ESTADO, estado)
      return json({ ok: true })
    }
    case 'POST chat/whatsappNumbers': {
      // Todo número tem WhatsApp no dev.
      const numeros = Array.isArray(corpo.numbers) ? corpo.numbers.map(String) : []
      return json(
        numeros.map((numero) => ({
          exists: true,
          jid: `${numero}@s.whatsapp.net`,
          number: numero,
        })),
      )
    }
    case 'POST chat/sendPresence':
      return json({ ok: true })
    case 'POST message/sendText': {
      if (!instancia || estado.instancias[instancia]?.estado !== 'open') {
        return json({ error: 'instance not connected' }, 400)
      }
      const para = String(corpo.number ?? '').replace(/\D/g, '')
      const id = `SIM${Date.now()}${Math.floor(Math.random() * 1000)}`
      estado.envios.push({ id, instancia, para, texto: String(corpo.text ?? ''), em: Date.now() })
      await gravarEstado(env.ESTADO, estado)
      return json({
        key: { fromMe: true, id, remoteJid: `${para}@s.whatsapp.net` },
        status: 'sent',
      })
    }
    case 'POST chat/getBase64FromMediaMessage':
      return json({ base64: '', mimetype: 'audio/ogg' })
    default:
      return json({ error: `rota do WhatsMiau não simulada: ${rota}` }, 404)
  }
}

/** Aviso do WhatsMiau para o motor (pelo service binding, no endereço que o motor configurou). */
async function avisarMotor(
  env: AmbienteDoSimulador,
  instancia: Instancia,
  evento: string,
  dados: unknown,
): Promise<number> {
  if (!instancia.avisos) return 0
  const resposta = await env.MOTOR.fetch(
    new Request(instancia.avisos, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event: evento,
        instance: instancia.nome,
        data: dados,
        date_time: new Date().toISOString(),
        sender: instancia.numero ? `${instancia.numero}@s.whatsapp.net` : null,
        server_url: 'https://pj-closer-simulador',
      }),
    }),
  )
  return resposta.status
}

export async function conectar(
  env: AmbienteDoSimulador,
  nome: string,
  numero: string,
): Promise<number> {
  const estado = await lerEstado(env.ESTADO)
  const instancia = estado.instancias[nome]
  if (!instancia) return 404
  instancia.estado = 'open'
  instancia.numero = numero.replace(/\D/g, '')
  await gravarEstado(env.ESTADO, estado)
  return avisarMotor(env, instancia, 'connection.update', {
    instance: nome,
    state: 'open',
    statusReason: 200,
    wuid: `${instancia.numero}@s.whatsapp.net`,
  })
}

export async function derrubar(env: AmbienteDoSimulador, nome: string): Promise<number> {
  const estado = await lerEstado(env.ESTADO)
  const instancia = estado.instancias[nome]
  if (!instancia) return 404
  instancia.estado = 'close'
  await gravarEstado(env.ESTADO, estado)
  return avisarMotor(env, instancia, 'connection.update', {
    instance: nome,
    state: 'close',
    statusReason: 428,
  })
}

export async function responder(
  env: AmbienteDoSimulador,
  nome: string,
  de: string,
  texto: string,
): Promise<number> {
  const estado = await lerEstado(env.ESTADO)
  const instancia = estado.instancias[nome]
  if (!instancia) return 404
  const numero = de.replace(/\D/g, '')
  return avisarMotor(env, instancia, 'messages.upsert', {
    key: { remoteJid: `${numero}@s.whatsapp.net`, fromMe: false, id: `SIMR${Date.now()}` },
    pushName: 'Empresa de teste',
    message: { conversation: texto },
    messageType: 'conversation',
    messageTimestamp: Math.floor(Date.now() / 1000),
  })
}

// ---------------------------------------------------------------------------------------------
// Woovi
// ---------------------------------------------------------------------------------------------

function corpoDaAssinatura(assinatura: Assinatura) {
  return {
    subscription: {
      globalID: assinatura.globalID,
      correlationID: assinatura.correlationID,
      value: assinatura.value,
      status: assinatura.status,
      pixRecurring: {
        status: assinatura.autorizacao,
        emv: `00020101SIMULADO${assinatura.globalID}`,
      },
      paymentLinkUrl: null,
    },
  }
}

function corpoDaParcela(assinatura: Assinatura) {
  return {
    installment: {
      globalID: assinatura.parcela,
      paymentSubscriptionGlobalID: assinatura.globalID,
      value: assinatura.value,
      status: 'COMPLETED',
      cobr: { status: 'COMPLETED', endToEndId: `E2ESIM${assinatura.parcela}` },
      dateGenerateCharge: new Date().toISOString(),
    },
  }
}

export async function woovi(
  pedido: Request,
  caminho: string,
  env: AmbienteDoSimulador,
): Promise<Response> {
  if (pedido.method === 'GET' && caminho === '/api/v1/webhook/public-keys') {
    return json({
      public_keys: [
        { key_identifier: 'simulador', is_current: true, key: btoa(env.WOOVI_CHAVE_PUBLICA) },
      ],
    })
  }
  if (!mesmoSegredo(pedido.headers.get('authorization'), env.WOOVI_APP_ID)) {
    return json({ error: 'appID inválido' }, 401)
  }
  const estado = await lerEstado(env.ESTADO)
  const achar = (id: string) =>
    estado.assinaturas[id] ??
    Object.values(estado.assinaturas).find((a) => a.correlationID === id) ??
    null

  if (pedido.method === 'POST' && caminho === '/api/v1/subscriptions') {
    const corpo = await corpoJson(pedido)
    const assinatura: Assinatura = {
      globalID: `SIMSUB${Date.now()}`,
      correlationID: typeof corpo.correlationID === 'string' ? corpo.correlationID : null,
      value: Number(corpo.value ?? 0),
      status: 'ACTIVE',
      autorizacao: 'CREATED',
      parcela: null,
    }
    estado.assinaturas[assinatura.globalID] = assinatura
    await gravarEstado(env.ESTADO, estado)
    return json(corpoDaAssinatura(assinatura))
  }
  // Parcelas da recorrência (a conferência do motor quando o aviso não chega). O simulador guarda
  // só a parcela paga na aprovação.
  const parcelas = caminho.match(/^\/api\/v1\/subscriptions\/([^/]+)\/installments$/)
  if (parcelas && pedido.method === 'GET') {
    const atual = achar(decodeURIComponent(parcelas[1]!))
    if (!atual) return json({ error: 'not found' }, 404)
    const lista = atual.parcela ? [corpoDaParcela(atual).installment] : []
    return json({
      installments: lista,
      pageInfo: {
        skip: 0,
        limit: 100,
        totalCount: lista.length,
        hasPreviousPage: false,
        hasNextPage: false,
      },
    })
  }
  const assinatura = caminho.match(/^\/api\/v1\/subscriptions\/([^/]+)(\/cancel)?$/)
  if (assinatura) {
    const atual = achar(decodeURIComponent(assinatura[1]!))
    if (!atual) return json({ error: 'not found' }, 404)
    if (assinatura[2] && pedido.method === 'PUT') {
      atual.status = 'INACTIVE'
      atual.autorizacao = 'CANCELED'
      await gravarEstado(env.ESTADO, estado)
    }
    return json(corpoDaAssinatura(atual))
  }
  const parcela = caminho.match(/^\/api\/v1\/installments\/([^/]+)$/)
  if (parcela && pedido.method === 'GET') {
    const id = decodeURIComponent(parcela[1]!)
    const dona = Object.values(estado.assinaturas).find((a) => a.parcela === id)
    return dona ? json(corpoDaParcela(dona)) : json({ error: 'not found' }, 404)
  }
  if (pedido.method === 'POST' && caminho === '/api/v1/refund') {
    return json({ refund: { status: 'IN_PROCESSING' } })
  }
  return json({ error: `rota da Woovi não simulada: ${pedido.method} ${caminho}` }, 404)
}

function pemParaBytes(pem: string): ArrayBuffer {
  const base64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const binario = atob(base64)
  const bytes = new Uint8Array(binario.length)
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i)
  return bytes.buffer
}

export async function assinarAviso(chavePrivadaPem: string, corpo: string): Promise<string> {
  const chave = await crypto.subtle.importKey(
    'pkcs8',
    pemParaBytes(chavePrivadaPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const assinatura = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(corpo)),
  )
  let binario = ''
  for (const byte of assinatura) binario += String.fromCharCode(byte)
  return btoa(binario)
}

async function avisarInterface(env: AmbienteDoSimulador, evento: string, dados: object) {
  const corpo = JSON.stringify({ event: evento, ...dados })
  const resposta = await env.INTERFACE.fetch(
    new Request('https://interface/api/pagamento/pix/aviso', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': await assinarAviso(env.WOOVI_CHAVE_PRIVADA, corpo),
      },
      body: corpo,
    }),
  )
  return resposta.status
}

// Os avisos da Woovi vêm com o objeto no nível de cima (`{ event, globalID, ... }`), e não
// embrulhado como nas respostas da API (`shared/pagamento/woovi/aviso.ts`).

/** Aprova a autorização e paga a primeira parcela, como o pagador faria no banco. */
export async function aprovarPix(env: AmbienteDoSimulador, id: string): Promise<number[]> {
  const estado = await lerEstado(env.ESTADO)
  const assinatura = estado.assinaturas[id]
  if (!assinatura) return [404]
  assinatura.autorizacao = 'APPROVED'
  assinatura.parcela ??= `SIMPAR${Date.now()}`
  await gravarEstado(env.ESTADO, estado)
  return [
    await avisarInterface(
      env,
      'PIX_AUTOMATIC_APPROVED',
      corpoDaAssinatura(assinatura).subscription,
    ),
    await avisarInterface(
      env,
      'PIX_AUTOMATIC_COBR_COMPLETED',
      corpoDaParcela(assinatura).installment,
    ),
  ]
}

export async function recusarPix(env: AmbienteDoSimulador, id: string): Promise<number[]> {
  const estado = await lerEstado(env.ESTADO)
  const assinatura = estado.assinaturas[id]
  if (!assinatura) return [404]
  assinatura.autorizacao = 'REJECTED'
  assinatura.status = 'INACTIVE'
  await gravarEstado(env.ESTADO, estado)
  return [
    await avisarInterface(
      env,
      'PIX_AUTOMATIC_REJECTED',
      corpoDaAssinatura(assinatura).subscription,
    ),
  ]
}

// ---------------------------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------------------------

const escapar = (texto: string) =>
  texto.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )

function botao(acao: string, campos: Record<string, string>, rotulo: string, extra = '') {
  const ocultos = Object.entries(campos)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${escapar(v)}">`)
    .join('')
  return `<form method="post" action="/acao/${acao}">${ocultos}${extra}<button>${rotulo}</button></form>`
}

export async function painel(env: AmbienteDoSimulador, recado = ''): Promise<Response> {
  const estado = await lerEstado(env.ESTADO)
  const instancias = Object.values(estado.instancias)
    .map(
      (
        i,
      ) => `<tr><td>${escapar(i.nome)}</td><td>${i.estado === 'open' ? 'conectada' : 'fechada'}</td>
      <td>${escapar(i.numero ?? '—')}</td><td>${
        i.estado === 'open'
          ? botao('derrubar', { instancia: i.nome }, 'Derrubar')
          : botao(
              'conectar',
              { instancia: i.nome },
              'Conectar',
              '<input name="numero" value="5511900000001" size="14">',
            )
      }</td></tr>`,
    )
    .join('')
  const envios = [...estado.envios]
    .reverse()
    .map(
      (e) => `<tr><td>${new Date(e.em).toISOString().slice(11, 19)}</td><td>${escapar(e.para)}</td>
      <td>${escapar(e.texto)}</td><td>${botao(
        'responder',
        { instancia: e.instancia, de: e.para },
        'Responder',
        '<input name="texto" value="Oi, tenho interesse" size="24">',
      )}</td></tr>`,
    )
    .join('')
  const assinaturas = Object.values(estado.assinaturas)
    .map(
      (a) => `<tr><td>${escapar(a.globalID)}</td><td>R$ ${(a.value / 100).toFixed(2)}</td>
      <td>${a.autorizacao}</td><td>${
        a.autorizacao === 'CREATED'
          ? botao('aprovar-pix', { id: a.globalID }, 'Aprovar e pagar') +
            botao('recusar-pix', { id: a.globalID }, 'Recusar')
          : ''
      }</td></tr>`,
    )
    .join('')
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<title>Simulador do PJ Closer (dev)</title>
<style>body{font:14px system-ui;margin:2rem;max-width:70rem}table{border-collapse:collapse;width:100%;margin-bottom:2rem}
td,th{border-bottom:1px solid #ddd;padding:.4rem;text-align:left;vertical-align:top}form{display:inline}
.recado{background:#eef;padding:.5rem}</style>
<h1>Simulador do PJ Closer (dev)</h1>
<p>WhatsApp e Pix de mentira: nada sai daqui para a rede de verdade.</p>
${recado ? `<p class="recado">${escapar(recado)}</p>` : ''}
<h2>Conexões</h2><table><tr><th>Instância</th><th>Estado</th><th>Número</th><th></th></tr>${instancias || '<tr><td colspan=4>Nenhuma: conecte o número no dev.</td></tr>'}</table>
<h2>Mensagens enviadas</h2><table><tr><th>Hora (UTC)</th><th>Para</th><th>Texto</th><th></th></tr>${envios || '<tr><td colspan=4>Nenhuma.</td></tr>'}</table>
<h2>Assinaturas Pix</h2><table><tr><th>Id</th><th>Valor</th><th>Autorização</th><th></th></tr>${assinaturas || '<tr><td colspan=4>Nenhuma.</td></tr>'}</table>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
}

export async function acaoDoPainel(
  pedido: Request,
  acao: string,
  env: AmbienteDoSimulador,
): Promise<Response> {
  const campos = Object.fromEntries((await pedido.formData()).entries()) as Record<string, string>
  let resultado: string
  switch (acao) {
    case 'conectar':
      resultado = `motor respondeu ${await conectar(env, campos.instancia ?? '', campos.numero ?? '')}`
      break
    case 'derrubar':
      resultado = `motor respondeu ${await derrubar(env, campos.instancia ?? '')}`
      break
    case 'responder':
      resultado = `motor respondeu ${await responder(env, campos.instancia ?? '', campos.de ?? '', campos.texto ?? '')}`
      break
    case 'aprovar-pix':
      resultado = `interface respondeu ${(await aprovarPix(env, campos.id ?? '')).join(', ')}`
      break
    case 'recusar-pix':
      resultado = `interface respondeu ${(await recusarPix(env, campos.id ?? '')).join(', ')}`
      break
    default:
      return new Response('ação desconhecida', { status: 404 })
  }
  return painel(env, `${acao}: ${resultado}`)
}

export async function tratar(pedido: Request, env: AmbienteDoSimulador): Promise<Response> {
  const url = new URL(pedido.url)
  if (url.pathname.startsWith('/whatsmiau/')) {
    return whatsmiau(pedido, url.pathname.slice('/whatsmiau'.length), env)
  }
  if (url.pathname.startsWith('/woovi/')) {
    return woovi(pedido, url.pathname.slice('/woovi'.length), env)
  }
  // O painel dispara avisos: só no domínio próprio, que o Cloudflare Access protege.
  if (url.hostname !== env.DOMINIO_DO_PAINEL) return new Response('não encontrado', { status: 404 })
  if (pedido.method === 'GET' && url.pathname === '/') return painel(env)
  const acao = url.pathname.match(/^\/acao\/([a-z-]+)$/)
  if (pedido.method === 'POST' && acao) return acaoDoPainel(pedido, acao[1]!, env)
  return new Response('não encontrado', { status: 404 })
}
