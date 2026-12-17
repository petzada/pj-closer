// Relato de erros da interface com o ambiente simulado: DSN de mentira e `fetch` interceptado.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ambiente', () => ({
  ambiente: () => ({ SENTRY_DSN: 'https://chave@o1.ingest.sentry.io/42' }),
}))

import { relatarErro, relatarErroDoPedido, relatarFalhaDaRota, relatarResposta } from './erros'

afterEach(() => vi.unstubAllGlobals())

function simularSentry() {
  const buscar = vi.fn(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', buscar)
  return buscar
}

const corpoDoEvento = (buscar: ReturnType<typeof simularSentry>, i = 0) =>
  JSON.parse(
    String((buscar.mock.calls[i] as unknown as [string, RequestInit])[1].body)
      .trim()
      .split('\n')[2]!,
  )

describe('relato de erros da interface', () => {
  it('manda a exceção mascarada e ignora o controle de fluxo do Next', async () => {
    const buscar = simularSentry()
    await relatarErro(new Error('falhou para ana@teste.com'), { rota: '/api/x?token=1' })
    expect(buscar).toHaveBeenCalledTimes(1)
    const evento = corpoDoEvento(buscar)
    expect(evento.exception.values[0].value).toBe('falhou para [email]')
    expect(evento.tags).toMatchObject({ origem: 'servidor', rota: '/api/x' })

    await relatarErro(
      Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/entrar' }),
    )
    expect(buscar).toHaveBeenCalledTimes(1)
  })

  it('leva a causa da falha de consulta (o erro do D1), mascarada e sem os parâmetros', async () => {
    const buscar = simularSentry()
    const doD1 = new Error('D1_ERROR: Network connection lost. ana@teste.com')
    const consulta = new Error('Failed query: update "contas" set x = ?\nparams: Ana,11912345678', {
      cause: doD1,
    })
    await relatarErro(consulta, { rota: '/api/onboarding/perfil/redigir' })
    const valores = corpoDoEvento(buscar).exception.values
    expect(valores).toHaveLength(2)
    // A causa mais funda vem primeiro; o erro lançado, com a pilha, por último.
    expect(valores[0]).toEqual({
      type: 'Error',
      value: 'D1_ERROR: Network connection lost. [email]',
    })
    expect(valores[1].value).toBe('Failed query: update "contas" set x = ?\nparams: [omitidos]')
    expect(valores[1].stacktrace).toBeDefined()
    expect(JSON.stringify(valores)).not.toContain('11912345678')
  })

  it('causa em ciclo ou que não é Error não trava o relato', async () => {
    const buscar = simularSentry()
    const a = new Error('a')
    const b = new Error('b', { cause: a })
    a.cause = b
    await relatarErro(a, { rota: '/api/ciclo' })
    expect(corpoDoEvento(buscar).exception.values.map((v: { value: string }) => v.value)).toEqual([
      'b',
      'a',
    ])
    await relatarErro(new Error('c', { cause: 'texto solto' }), { rota: '/api/texto' })
    expect(
      corpoDoEvento(buscar, 1).exception.values.map((v: { value: string }) => v.value),
    ).toEqual(['texto solto', 'c'])
    await relatarErro(new Error('d', { cause: Object.create(null) }), {
      rota: '/api/sem-prototipo',
    })
    expect(
      corpoDoEvento(buscar, 2).exception.values.map((v: { value: string }) => v.value),
    ).toEqual(['causa sem mensagem', 'd'])
  })

  it('resposta 5xx vira evento com a mensagem da rota; 4xx não', async () => {
    const buscar = simularSentry()
    const pedido = new Request('https://pj-closer.teste/api/pagamento/pix/iniciar?a=1', {
      method: 'POST',
    })
    await relatarResposta(pedido, Response.json({ erro: 'Banco fora.' }, { status: 400 }))
    expect(buscar).not.toHaveBeenCalled()
    const resposta = Response.json({ erro: 'Banco fora.' }, { status: 502 })
    await relatarResposta(pedido, resposta)
    expect(corpoDoEvento(buscar).exception.values[0].value).toBe(
      'POST /api/pagamento/pix/iniciar respondeu 502: Banco fora.',
    )
    // A resposta continua legível para quem a devolve.
    expect(await resposta.json()).toEqual({ erro: 'Banco fora.' })
  })

  it('rota que pega a própria exceção relata a causa, e o 500 dela não repete sem causa', async () => {
    const buscar = simularSentry()
    const pedido = new Request('https://pj-closer.teste/api/conversas?aba=abordadas')
    const falha = new Error('Failed query: select 1', {
      cause: new Error('D1_ERROR: internal error'),
    })
    const resposta = await relatarFalhaDaRota(
      pedido,
      falha,
      Response.json({ erro: 'Algo deu errado.' }, { status: 500 }),
    )
    await relatarResposta(pedido, resposta)
    expect(buscar).toHaveBeenCalledTimes(1)
    const evento = corpoDoEvento(buscar)
    expect(evento.exception.values[0].value).toBe('D1_ERROR: internal error')
    expect(evento.tags).toMatchObject({ rota: '/api/conversas', status: '500' })
    expect(await resposta.json()).toEqual({ erro: 'Algo deu errado.' })
  })

  it('o mesmo erro para de ir ao Sentry depois do teto', async () => {
    const buscar = simularSentry()
    for (let i = 0; i < 8; i++) await relatarErro(new Error('repetido'), { rota: '/api/teto' })
    expect(buscar).toHaveBeenCalledTimes(5)
  })

  it('erro de tela vai com a rota sem valores; o que a rota com sessão já relatou não repete', async () => {
    const buscar = simularSentry()
    await relatarErroDoPedido(
      new Error('tela quebrou'),
      { path: '/c/abc123?x=1' },
      { routePath: '/c/[id]', routeType: 'render', renderSource: 'server-rendering' },
    )
    expect(buscar).toHaveBeenCalledTimes(1)
    const evento = corpoDoEvento(buscar)
    expect(evento.tags).toMatchObject({ rota: '/c/[id]', tipo_de_rota: 'render' })
    expect(JSON.stringify(evento)).not.toContain('abc123')

    // `comConta` relata e lança de novo; o Next entrega o mesmo erro ao `onRequestError`.
    const daRota = new Error('rota quebrou')
    await relatarErro(daRota, { rota: '/api/conta' })
    await relatarErroDoPedido(daRota, { path: '/api/conta' }, { routeType: 'route' })
    expect(buscar).toHaveBeenCalledTimes(2)
  })
})
