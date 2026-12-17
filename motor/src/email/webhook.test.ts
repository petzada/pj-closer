// Supressão automática de destinatário com devolução repetida (#165): aviso (webhook) da
// MillionSend assinado, resultado gravado no e-mail e supressão dos e-mails de marketing. Provedor
// de e-mail e API da MillionSend simulados (nunca a MillionSend real).
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EmailParaEnviar, ProvedorDeEmail, TipoDeEmail } from '../../../shared/contratos/email'
import { DIA_MS, HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import { daConta, global } from '../../../shared/db/dono'
import { configuracoes, conexoes } from '../../../shared/db/esquema'
import { repositorioDeEmails } from '../../../shared/db/repos/emails/emails'
import { bancoDeTeste, criarContaDeTeste } from '../../../shared/db/testes/isolamento'
import { enviarEmailsPendentes } from '../../../shared/email/envio'
import {
  assinaturaDoAvisoConfere,
  entregaDoAviso,
  EVENTOS_DO_WEBHOOK,
  interacaoDoAviso,
  JANELA_DAS_DEVOLUCOES_TEMPORARIAS_MS,
  motivoDaSupressao,
  segredoDoCaminhoDaMillionSend,
  segredoDoWebhook,
} from '../../../shared/email/supressao'
import motor from '../index'
import type { Ambiente } from '../ambiente'
import {
  CHAVE_DO_WEBHOOK,
  enderecoDoWebhook,
  garantirWebhook,
  NOVA_TENTATIVA_DO_WEBHOOK_MS,
  REVISAO_DO_WEBHOOK_MS,
} from './webhook'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

const AGORA = Date.UTC(2026, 10, 24, 15, 0)
const ambiente = env as unknown as Ambiente

afterEach(() => vi.restoreAllMocks())

// ---------------------------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------------------------

async function assinar(segredo: string, id: string, timestamp: string, corpo: string) {
  const chave = Uint8Array.from(atob(segredo.replace(/^whsec_/, '')), (c) => c.charCodeAt(0))
  const importada = await crypto.subtle.importKey(
    'raw',
    chave,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    importada,
    new TextEncoder().encode(`${id}.${timestamp}.${corpo}`),
  )
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`
}

/** Corpo do aviso como a MillionSend manda (com o endereço, que o motor não pode guardar). */
function avisoDe(
  tipo: string,
  emailId: string,
  em: number,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const criado = new Date(em).toISOString()
  return {
    type: tipo,
    created_at: criado,
    data: {
      email_id: emailId,
      from: 'PJ Closer <suporte@pjcloser.com>',
      to: ['pessoa.de.teste@exemplo.invalid'],
      subject: 'Assunto',
      created_at: criado,
      ...extra,
    },
  }
}

/** Manda o aviso assinado pela rota do motor, como a MillionSend. */
async function postarAviso(
  corpo: unknown,
  opcoes: { agora?: number; segredo?: string; id?: string } = {},
) {
  const agora = opcoes.agora ?? AGORA
  vi.spyOn(Date, 'now').mockReturnValue(agora)
  const texto = JSON.stringify(corpo)
  const id = opcoes.id ?? `msg_${crypto.randomUUID()}`
  const timestamp = String(Math.floor(agora / 1000))
  const segredo = opcoes.segredo ?? (await segredoDoWebhook(ambiente.EMAIL_WEBHOOK_SECRET))
  const resposta = await motor.fetch(
    new Request(await enderecoDoWebhook({ ...ambiente, MOTOR_URL: 'https://motor.teste' }), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': timestamp,
        'webhook-signature': await assinar(segredo, id, timestamp, texto),
      },
      body: texto,
    }),
    env,
    createExecutionContext(),
  )
  vi.mocked(Date.now).mockRestore()
  return resposta
}

/** Conta com o número banido (o aviso de banimento sempre vale) e o provedor de e-mail simulado. */
async function cenario() {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1, 'supressao')
  const conexaoId = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conexoes, {
    vendedorId: vendedorPrincipalDa(contaId),
    id: conexaoId,
    instancia: `instancia-${conexaoId}`,
    estado: 'banida',
    criadoEm: 1,
    atualizadoEm: 1,
  })
  const enviados: (EmailParaEnviar & { id: string })[] = []
  const provedor: ProvedorDeEmail = {
    enviar: vi.fn(async (email: EmailParaEnviar) => {
      const id = crypto.randomUUID()
      enviados.push({ ...email, id })
      return { idNoProvedor: id }
    }),
  }
  const repo = repositorioDeEmails(d1, contaId)
  let n = 0
  /** Põe um aviso de banimento (transacional) na fila, envia e devolve o id no provedor. */
  async function enviarTransacional(agora: number): Promise<string> {
    n += 1
    await repo.enfileirar(
      { tipo: 'numero_banido', chave: `banimento:${conexaoId}:${n}`, dados: { conexaoId } },
      agora,
    )
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: '', agora })
    const meu = enviados.filter((e) => e.para === `${contaId}@teste.invalid`).at(-1)
    if (!meu) throw new Error('o e-mail devia ter saído')
    return meu.id
  }
  /** Tenta mandar um lembrete de onboarding (marketing) e devolve o estado dele. */
  async function lembrete(agora: number, tipo: TipoDeEmail = 'onboarding_lembrete') {
    n += 1
    await repo.enfileirar({ tipo, chave: `lembrete:${n}`, dados: { lembreteNumero: 1 } }, agora)
    await enviarEmailsPendentes({ d1, provedor: () => provedor, siteUrl: '', agora })
    return (await repo.listar()).find((e) => e.chave === `lembrete:${n}`)
  }
  return { d1, contaId, repo, enviarTransacional, lembrete }
}

const devolucao = (emailId: string, em: number, tipo = 'Transient') =>
  avisoDe('email.bounced', emailId, em, { bounce: { type: tipo, subType: 'MailboxFull' } })

// ---------------------------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------------------------

describe('critério da supressão', () => {
  const temp = (em: number) => ({ entrega: 'devolvido_temporario' as const, entregaEm: em })
  const ok = (em: number) => ({ entrega: 'entregue' as const, entregaEm: em })

  // A contagem das devoluções temporárias (2 suprimem, 1 não, uma entrega no meio zera) é
  // conferida pela rota, em 'aviso da MillionSend e supressão'.
  it('devolução temporária mais velha que a janela não conta', () => {
    const velha = AGORA - JANELA_DAS_DEVOLUCOES_TEMPORARIAS_MS - 1
    expect(motivoDaSupressao([temp(AGORA - HORA_MS), temp(velha)], AGORA)).toBeNull()
  })

  it('devolução definitiva ou reclamação suprimem na primeira', () => {
    const definitiva = { entrega: 'devolvido_definitivo' as const, entregaEm: AGORA - DIA_MS * 90 }
    expect(motivoDaSupressao([definitiva], AGORA)).toBe('devolução definitiva')
    const spam = { entrega: 'reclamacao' as const, entregaEm: AGORA }
    expect(motivoDaSupressao([spam, ok(AGORA - DIA_MS)], AGORA)).toBe('marcado como spam')
  })

  it('o aviso vira só id e resultado, sem o endereço', () => {
    const lido = entregaDoAviso(devolucao('e-1', AGORA))
    expect(lido).toEqual({ emailId: 'e-1', entrega: 'devolvido_temporario', em: AGORA })
    expect(entregaDoAviso(devolucao('e-1', AGORA, 'Permanent'))?.entrega).toBe(
      'devolvido_definitivo',
    )
    expect(entregaDoAviso(avisoDe('email.delivered', 'e-2', AGORA))?.entrega).toBe('entregue')
    expect(entregaDoAviso(avisoDe('email.complained', 'e-3', AGORA))?.entrega).toBe('reclamacao')
    expect(entregaDoAviso(avisoDe('email.delivery_delayed', 'e-4', AGORA))).toBeNull()
    expect(entregaDoAviso({ type: 'email.bounced', data: {} })).toBeNull()
    expect(JSON.stringify(lido)).not.toContain('@')
  })

  it('abertura e clique viram só id e horário (sem IP, navegador nem link); prefetch não conta', () => {
    const quando = new Date(AGORA + MINUTO_MS).toISOString()
    const aberto = interacaoDoAviso(
      avisoDe('email.opened', 'e-1', AGORA, {
        open: { ipAddress: '203.0.113.9', userAgent: 'Navegador', timestamp: quando },
      }),
    )
    expect(aberto).toEqual({ emailId: 'e-1', interacao: 'abertura', em: AGORA + MINUTO_MS })
    const clicado = interacaoDoAviso(
      avisoDe('email.clicked', 'e-1', AGORA, {
        click: {
          link: 'https://pjcloser.com/app?email=pessoa@exemplo.invalid',
          ipAddress: '203.0.113.9',
          userAgent: 'Navegador',
          timestamp: quando,
        },
      }),
    )
    expect(clicado).toEqual({ emailId: 'e-1', interacao: 'clique', em: AGORA + MINUTO_MS })
    expect(JSON.stringify([aberto, clicado])).not.toMatch(/203\.0|Navegador|https?:|@/)
    // sem o horário do detalhe, vale o do aviso
    expect(interacaoDoAviso(avisoDe('email.opened', 'e-2', AGORA))?.em).toBe(AGORA)
    expect(
      interacaoDoAviso(
        avisoDe('email.prefetched', 'e-3', AGORA, {
          open: { reason: 'apple_mpp', timestamp: quando },
        }),
      ),
    ).toBeNull()
    expect(interacaoDoAviso(avisoDe('email.delivered', 'e-4', AGORA))).toBeNull()
    expect(interacaoDoAviso({ type: 'email.opened', data: {} })).toBeNull()
    // abertura e clique não são resultado de entrega
    expect(entregaDoAviso(avisoDe('email.opened', 'e-5', AGORA))).toBeNull()
    expect(entregaDoAviso(avisoDe('email.clicked', 'e-5', AGORA))).toBeNull()
  })
})

describe('assinatura do aviso (Standard Webhooks)', () => {
  it('confere a assinatura certa, recusa a errada, a velha e a sem cabeçalhos', async () => {
    const segredo = await segredoDoWebhook('outro-segredo')
    expect(segredo).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    const corpo = '{"type":"email.delivered"}'
    const ts = String(Math.floor(AGORA / 1000))
    const assinatura = await assinar(segredo, 'msg_1', ts, corpo)
    const cab = { id: 'msg_1', timestamp: ts, assinatura }
    expect(await assinaturaDoAvisoConfere(segredo, cab, corpo, AGORA)).toBe(true)
    // troca de segredo: duas assinaturas, basta uma
    const dupla = { ...cab, assinatura: `v1,AAAA ${assinatura}` }
    expect(await assinaturaDoAvisoConfere(segredo, dupla, corpo, AGORA)).toBe(true)
    expect(await assinaturaDoAvisoConfere(segredo, cab, `${corpo} `, AGORA)).toBe(false)
    const outro = await segredoDoWebhook('mais-um')
    expect(await assinaturaDoAvisoConfere(outro, cab, corpo, AGORA)).toBe(false)
    expect(await assinaturaDoAvisoConfere(segredo, cab, corpo, AGORA + 10 * MINUTO_MS)).toBe(false)
    expect(
      await assinaturaDoAvisoConfere(segredo, { ...cab, assinatura: null }, corpo, AGORA),
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// Ponta a ponta: rota do motor, gravação e supressão
// ---------------------------------------------------------------------------------------------

describe('aviso da MillionSend e supressão (#165)', () => {
  it('2 devoluções temporárias seguidas suprimem o marketing; o transacional continua', async () => {
    const c = await cenario()
    const primeiro = await c.enviarTransacional(AGORA - 2 * DIA_MS)
    expect((await postarAviso(devolucao(primeiro, AGORA - 2 * DIA_MS + HORA_MS))).status).toBe(200)
    // uma devolução só: o lembrete ainda sai
    expect(await c.lembrete(AGORA - DIA_MS)).toMatchObject({ estado: 'enviado' })

    const segundo = await c.enviarTransacional(AGORA - DIA_MS + MINUTO_MS)
    await postarAviso(devolucao(segundo, AGORA - HORA_MS))
    const suprimido = await c.lembrete(AGORA)
    expect(suprimido).toMatchObject({
      estado: 'descartado',
      erro: 'destinatário suprimido: 2 devoluções temporárias seguidas',
    })
    // o transacional continua saindo
    const terceiro = await c.enviarTransacional(AGORA + MINUTO_MS)

    // ele foi entregue: a supressão sai, e o lembrete volta a sair
    await postarAviso(avisoDe('email.delivered', terceiro, AGORA + 2 * MINUTO_MS))
    expect(await c.lembrete(AGORA + HORA_MS)).toMatchObject({ estado: 'enviado' })
  })

  it('uma entrega entre as devoluções zera a contagem', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - 3 * HORA_MS)
    const b = await c.enviarTransacional(AGORA - 2 * HORA_MS)
    const d = await c.enviarTransacional(AGORA - HORA_MS)
    await postarAviso(devolucao(a, AGORA - 3 * HORA_MS + MINUTO_MS))
    await postarAviso(avisoDe('email.delivered', b, AGORA - 2 * HORA_MS + MINUTO_MS))
    await postarAviso(devolucao(d, AGORA - HORA_MS + MINUTO_MS))
    expect(await c.lembrete(AGORA)).toMatchObject({ estado: 'enviado' })
  })

  it('devolução definitiva suprime na primeira', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - HORA_MS)
    await postarAviso(devolucao(a, AGORA - MINUTO_MS, 'Permanent'))
    expect(await c.lembrete(AGORA)).toMatchObject({
      estado: 'descartado',
      erro: 'destinatário suprimido: devolução definitiva',
    })
  })

  it('aviso repetido ou fora de ordem não muda o resultado gravado', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - HORA_MS)
    const mesmoId = 'msg_repetido'
    await postarAviso(devolucao(a, AGORA - 30 * MINUTO_MS), { id: mesmoId })
    await postarAviso(devolucao(a, AGORA - 30 * MINUTO_MS), { id: mesmoId })
    // um "entregue" mais velho chegando depois não apaga a devolução
    await postarAviso(avisoDe('email.delivered', a, AGORA - 50 * MINUTO_MS))
    expect(await c.repo.ultimasEntregas(5)).toEqual([
      { entrega: 'devolvido_temporario', entregaEm: AGORA - 30 * MINUTO_MS },
    ])
  })

  it('assinatura errada: 401 e nada gravado; evento que não conta ou e-mail de fora: 200', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - HORA_MS)
    const falso = await postarAviso(devolucao(a, AGORA), {
      segredo: await segredoDoWebhook('segredo-errado'),
    })
    expect(falso.status).toBe(401)
    expect(await c.repo.ultimasEntregas(5)).toEqual([])

    const atraso = await postarAviso(avisoDe('email.delivery_delayed', a, AGORA))
    expect(await atraso.json()).toEqual({ ok: true, tratado: false })
    const deFora = await postarAviso(devolucao(crypto.randomUUID(), AGORA))
    expect(deFora.status).toBe(200)
    expect(await deFora.json()).toEqual({ ok: true, tratado: false })
  })

  it('nenhum endereço de e-mail nos registros', async () => {
    const c = await cenario()
    const registros: unknown[] = []
    for (const nivel of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, nivel).mockImplementation((...args: unknown[]) => {
        registros.push(args)
      })
    }
    const a = await c.enviarTransacional(AGORA - 2 * HORA_MS)
    const b = await c.enviarTransacional(AGORA - HORA_MS)
    await postarAviso(devolucao(a, AGORA - 90 * MINUTO_MS))
    await postarAviso(devolucao(b, AGORA - 30 * MINUTO_MS))
    await c.lembrete(AGORA)
    expect(registros.length).toBeGreaterThan(0)
    expect(JSON.stringify(registros)).not.toMatch(/@/)
  })
})

describe('abertura e clique pelo aviso da MillionSend', () => {
  const abertura = (emailId: string, em: number) =>
    avisoDe('email.opened', emailId, em, {
      open: {
        ipAddress: '203.0.113.9',
        userAgent: 'Navegador',
        timestamp: new Date(em).toISOString(),
      },
    })
  const clique = (emailId: string, em: number) =>
    avisoDe('email.clicked', emailId, em, {
      click: {
        link: 'https://pjcloser.com/app',
        ipAddress: '203.0.113.9',
        userAgent: 'Navegador',
        timestamp: new Date(em).toISOString(),
      },
    })

  async function doEmail(c: Awaited<ReturnType<typeof cenario>>, idNoProvedor: string) {
    const linha = (await c.repo.listar()).find((e) => e.idNoProvedor === idNoProvedor)
    if (!linha) throw new Error('e-mail não achado')
    return linha
  }

  it('grava a primeira abertura e o primeiro clique; repetição não muda; mais velho vale', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - HORA_MS)
    const resposta = await postarAviso(abertura(a, AGORA - 30 * MINUTO_MS), { id: 'msg_aberto' })
    expect(await resposta.json()).toEqual({ ok: true, tratado: true })
    // o mesmo aviso de novo (entrega "pelo menos uma vez") e uma abertura mais nova: nada muda
    await postarAviso(abertura(a, AGORA - 30 * MINUTO_MS), { id: 'msg_aberto' })
    await postarAviso(abertura(a, AGORA - 10 * MINUTO_MS))
    expect(await doEmail(c, a)).toMatchObject({
      abertoEm: AGORA - 30 * MINUTO_MS,
      clicadoEm: null,
    })
    // uma abertura mais velha que chegou atrasada passa a ser a primeira
    await postarAviso(abertura(a, AGORA - 40 * MINUTO_MS))
    expect((await doEmail(c, a)).abertoEm).toBe(AGORA - 40 * MINUTO_MS)

    await postarAviso(clique(a, AGORA - 20 * MINUTO_MS))
    await postarAviso(clique(a, AGORA - 20 * MINUTO_MS))
    await postarAviso(clique(a, AGORA - 5 * MINUTO_MS))
    const gravado = await doEmail(c, a)
    expect(gravado).toMatchObject({
      abertoEm: AGORA - 40 * MINUTO_MS,
      clicadoEm: AGORA - 20 * MINUTO_MS,
    })
    // nada de IP, navegador ou link no banco
    expect(JSON.stringify(gravado)).not.toMatch(/203\.0|Navegador|pjcloser\.com\/app/)
  })

  it('abertura e clique não mexem na entrega nem na supressão', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - 2 * HORA_MS)
    const b = await c.enviarTransacional(AGORA - HORA_MS)
    await postarAviso(devolucao(a, AGORA - 90 * MINUTO_MS))
    await postarAviso(devolucao(b, AGORA - 50 * MINUTO_MS))
    await postarAviso(abertura(b, AGORA - 40 * MINUTO_MS))
    await postarAviso(clique(b, AGORA - 30 * MINUTO_MS))
    expect(await doEmail(c, b)).toMatchObject({
      entrega: 'devolvido_temporario',
      entregaEm: AGORA - 50 * MINUTO_MS,
    })
    expect(await c.repo.ultimasEntregas(5)).toEqual([
      { entrega: 'devolvido_temporario', entregaEm: AGORA - 50 * MINUTO_MS },
      { entrega: 'devolvido_temporario', entregaEm: AGORA - 90 * MINUTO_MS },
    ])
    expect(await c.lembrete(AGORA)).toMatchObject({ estado: 'descartado' })

    // e um e-mail sem aviso de entrega segue sem entrega depois de aberto
    const d = await c.enviarTransacional(AGORA)
    await postarAviso(abertura(d, AGORA + MINUTO_MS))
    expect(await doEmail(c, d)).toMatchObject({ entrega: null, entregaEm: null })
  })

  it('prefetch (robô) é ignorado; e-mail de fora responde 200 sem gravar', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - HORA_MS)
    const robo = await postarAviso(
      avisoDe('email.prefetched', a, AGORA, {
        open: { reason: 'apple_mpp', timestamp: new Date(AGORA).toISOString() },
      }),
    )
    expect(await robo.json()).toEqual({ ok: true, tratado: false })
    expect(await doEmail(c, a)).toMatchObject({ abertoEm: null, clicadoEm: null })
    const deFora = await postarAviso(abertura(crypto.randomUUID(), AGORA))
    expect(deFora.status).toBe(200)
    expect(await deFora.json()).toEqual({ ok: true, tratado: false })
  })
})

describe('caminho do webhook', () => {
  it('a MillionSend usa um segredo de caminho próprio; o EMAIL_WEBHOOK_SECRET não vale nem aparece', async () => {
    const endereco = await enderecoDoWebhook(ambiente)
    expect(endereco).not.toContain(ambiente.EMAIL_WEBHOOK_SECRET)
    expect(endereco).toBe(
      `${ambiente.MOTOR_URL}/avisos/millionsend/${await segredoDoCaminhoDaMillionSend(ambiente.EMAIL_WEBHOOK_SECRET)}`,
    )
    const corpo = JSON.stringify(avisoDe('email.delivered', 'x', AGORA))
    const comOSegredoDoWhatsapp = await motor.fetch(
      new Request(`https://motor.teste/avisos/millionsend/${ambiente.EMAIL_WEBHOOK_SECRET}`, {
        method: 'POST',
        body: corpo,
      }),
      env,
      createExecutionContext(),
    )
    expect(comOSegredoDoWhatsapp.status).toBe(404)
  })

  it('reclamação de spam suprime o marketing mesmo depois de uma entrega', async () => {
    const c = await cenario()
    const a = await c.enviarTransacional(AGORA - 2 * HORA_MS)
    const b = await c.enviarTransacional(AGORA - HORA_MS)
    await postarAviso(avisoDe('email.complained', a, AGORA - 90 * MINUTO_MS))
    await postarAviso(avisoDe('email.delivered', b, AGORA - 30 * MINUTO_MS))
    expect(await c.lembrete(AGORA)).toMatchObject({
      estado: 'descartado',
      erro: 'destinatário suprimido: marcado como spam',
    })
  })
})

// ---------------------------------------------------------------------------------------------
// Cadastro do webhook
// ---------------------------------------------------------------------------------------------

describe('cadastro do webhook na MillionSend', () => {
  interface Existente {
    id: string
    endpoint: string
    status: string
    segredo?: string
    eventos?: string[] | null
  }

  /** API simulada: `paginas` são as páginas de `GET /webhooks`, em ordem. */
  function apiSimulada(paginas: Existente[][] = [[]], falhar = false) {
    const chamadas: { metodo: string; caminho: string; corpo: unknown }[] = []
    const todos = paginas.flat()
    const pedir = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const metodo = init?.method ?? 'GET'
      const endereco = new URL(String(url))
      const caminho = endereco.pathname
      chamadas.push({ metodo, caminho, corpo: init?.body ? JSON.parse(String(init.body)) : null })
      if (falhar) return Response.json({ message: 'fora do ar' }, { status: 503 })
      if (metodo === 'GET' && caminho === '/webhooks') {
        const depois = endereco.searchParams.get('after')
        const indice = depois ? paginas.findIndex((p) => p.at(-1)?.id === depois) + 1 : 0
        const pagina = paginas[indice] ?? []
        return Response.json({
          object: 'list',
          data: pagina.map(({ id, endpoint, status }) => ({ id, endpoint, status })),
          has_more: indice < paginas.length - 1,
        })
      }
      const doId = todos.find((w) => caminho.startsWith(`/webhooks/${w.id}`))
      if (metodo === 'GET' && doId) {
        return Response.json({
          object: 'webhook',
          id: doId.id,
          signing_secret: doId.segredo,
          events: doId.eventos === undefined ? [...EVENTOS_DO_WEBHOOK] : doId.eventos,
        })
      }
      return Response.json({ object: 'webhook', id: 'w-novo', signing_secret: 'whsec_x' })
    }) as unknown as typeof fetch
    return { pedir, chamadas }
  }

  async function semConferencia() {
    await global(bancoDeTeste()).apagar(configuracoes, eq(configuracoes.chave, CHAVE_DO_WEBHOOK))
  }

  const comChave = { ...ambiente, DB: bancoDeTeste(), MILLIONSEND_API_KEY: 'ms_teste' }

  it('cria uma vez, com os eventos e o segredo derivado; depois só confere uma vez por dia', async () => {
    await semConferencia()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const api = apiSimulada()
    expect(await garantirWebhook(comChave, AGORA, api.pedir)).toBe('criado')
    expect(api.chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
      'GET /webhooks',
      'POST /webhooks',
    ])
    expect(api.chamadas[1].corpo).toEqual({
      endpoint: await enderecoDoWebhook(comChave),
      events: [...EVENTOS_DO_WEBHOOK],
      signing_secret: await segredoDoWebhook(comChave.EMAIL_WEBHOOK_SECRET),
    })

    expect(await garantirWebhook(comChave, AGORA + HORA_MS, api.pedir)).toBe('em_dia')
    expect(api.chamadas).toHaveLength(2)
  })

  it('acha o webhook em outra página; com o nosso segredo, não mexe; com outro, troca', async () => {
    await semConferencia()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const endpoint = await enderecoDoWebhook(comChave)
    const segredo = await segredoDoWebhook(comChave.EMAIL_WEBHOOK_SECRET)
    const outros = [{ id: 'w-1', endpoint: 'https://outro.invalid/a', status: 'enabled' }]
    const nosso = { id: 'w-2', endpoint, status: 'enabled', segredo }
    const certo = apiSimulada([outros, [nosso]])
    expect(await garantirWebhook(comChave, AGORA, certo.pedir)).toBe('existente')
    expect(certo.chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual([
      'GET /webhooks',
      'GET /webhooks',
      'GET /webhooks/w-2',
    ])

    await semConferencia()
    const manual = apiSimulada([[{ ...nosso, segredo: 'whsec_outro' }]])
    expect(await garantirWebhook(comChave, AGORA, manual.pedir)).toBe('segredo_trocado')
    expect(manual.chamadas.at(-1)).toEqual({
      metodo: 'POST',
      caminho: '/webhooks/w-2/rotate',
      corpo: { signing_secret: segredo, overlap_hours: 0 },
    })
  })

  it('webhook antigo sem abertura e clique: acrescenta os eventos que faltam, sem tirar nenhum', async () => {
    await semConferencia()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const endpoint = await enderecoDoWebhook(comChave)
    const segredo = await segredoDoWebhook(comChave.EMAIL_WEBHOOK_SECRET)
    const antigos = ['email.delivered', 'email.bounced', 'email.complained', 'email.sent']
    const api = apiSimulada([
      [{ id: 'w-3', endpoint, status: 'enabled', segredo, eventos: antigos }],
    ])
    expect(await garantirWebhook(comChave, AGORA, api.pedir)).toBe('eventos_atualizados')
    expect(api.chamadas.at(-1)).toEqual({
      metodo: 'PATCH',
      caminho: '/webhooks/w-3',
      corpo: { events: [...antigos, 'email.opened', 'email.clicked'] },
    })

    // "todos os eventos" (events: null) fica como está
    await semConferencia()
    const todos = apiSimulada([
      [{ id: 'w-4', endpoint, status: 'enabled', segredo, eventos: null }],
    ])
    expect(await garantirWebhook(comChave, AGORA, todos.pedir)).toBe('existente')
    expect(todos.chamadas.map((c) => c.metodo)).not.toContain('PATCH')
  })

  it('conferência salva antes de um evento novo entrar na lista confere de novo na hora', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const endpoint = await enderecoDoWebhook(comChave)
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
    const marcaVelha = [...new Uint8Array(bytes)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    const valor = JSON.stringify({ marca: marcaVelha, em: AGORA, ok: true })
    await global(comChave.DB)
      .inserir(configuracoes, { chave: CHAVE_DO_WEBHOOK, valor, atualizadoEm: AGORA })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: AGORA } })
    const api = apiSimulada()
    expect(await garantirWebhook(comChave, AGORA + MINUTO_MS, api.pedir)).toBe('criado')
  })

  it('falha não lança, não registra segredo e tenta de novo depois de uma hora; sem a chave, nada', async () => {
    await semConferencia()
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fora = apiSimulada([[]], true)
    expect(await garantirWebhook(comChave, AGORA, fora.pedir)).toBe('falhou')
    const registrado = JSON.stringify(erros.mock.calls)
    expect(registrado).not.toContain(comChave.EMAIL_WEBHOOK_SECRET)
    expect(registrado).not.toContain(
      await segredoDoCaminhoDaMillionSend(comChave.EMAIL_WEBHOOK_SECRET),
    )
    expect(await garantirWebhook(comChave, AGORA + MINUTO_MS, fora.pedir)).toBe('em_dia')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const volta = apiSimulada()
    expect(await garantirWebhook(comChave, AGORA + NOVA_TENTATIVA_DO_WEBHOOK_MS, volta.pedir)).toBe(
      'criado',
    )
    expect(
      await garantirWebhook(
        comChave,
        AGORA + NOVA_TENTATIVA_DO_WEBHOOK_MS + REVISAO_DO_WEBHOOK_MS,
        volta.pedir,
      ),
    ).not.toBe('em_dia')

    const semChave = apiSimulada()
    expect(
      await garantirWebhook({ ...comChave, MILLIONSEND_API_KEY: undefined }, AGORA, semChave.pedir),
    ).toBe('sem_configuracao')
    expect(semChave.chamadas).toHaveLength(0)
  })
})
