import { describe, expect, it, vi } from 'vitest'
import { enviarErroAoSentry, eventoDoErro, lerDsn, quadrosDaPilha } from './envelope'

const DSN = 'https://chavepublica@o123.ingest.us.sentry.io/4567'

describe('envio de erro ao Sentry sem o SDK', () => {
  it('lê o DSN e recusa o que não é DSN', () => {
    expect(lerDsn(DSN)).toEqual({
      url: 'https://o123.ingest.us.sentry.io/api/4567/envelope/',
      chave: 'chavepublica',
      dsn: DSN,
    })
    expect(lerDsn('')).toBeNull()
    expect(lerDsn(undefined)).toBeNull()
    expect(lerDsn('https://o123.ingest.sentry.io/4567')).toBeNull()
    expect(lerDsn('não é url')).toBeNull()
  })

  it('lê pilhas do V8 e do Firefox, do quadro mais antigo ao mais novo', () => {
    const v8 = quadrosDaPilha(
      'Error: x\n    at novo (https://pjcloser.com/_next/a.js:1:20)\n    at https://pjcloser.com/_next/b.js?v=1:3:4',
    )
    expect(v8).toEqual([
      {
        function: '?',
        filename: 'https://pjcloser.com/_next/b.js',
        lineno: 3,
        colno: 4,
        in_app: true,
      },
      {
        function: 'novo',
        filename: 'https://pjcloser.com/_next/a.js',
        lineno: 1,
        colno: 20,
        in_app: true,
      },
    ])
    expect(quadrosDaPilha('f@chrome-extension://abc/x.js:1:2')[0]!.in_app).toBe(false)
    expect(quadrosDaPilha(null)).toEqual([])
  })

  it('mascara mensagem, rota e etiquetas e não leva usuário nem conta', () => {
    const evento = eventoDoErro(
      {
        tipo: 'TypeError',
        mensagem: 'falhou para ana@teste.com no (11) 91234-5678',
        origem: 'navegador',
        rota: '/assinar?token=segredo',
        etiquetas: { passo: 'pix_enviou', 'Chave Ruim': 'x' },
      },
      1_000,
    )
    expect(evento).toMatchObject({
      timestamp: 1,
      transaction: '/assinar',
      tags: { worker: 'pj-closer-web', origem: 'navegador', rota: '/assinar', passo: 'pix_enviou' },
      exception: { values: [{ type: 'TypeError', value: 'falhou para [email] no [telefone]' }] },
    })
    expect(JSON.stringify(evento)).not.toContain('segredo')
    expect(JSON.stringify(evento)).not.toContain('Chave Ruim')

    // Os ids do caminho (conta, vendedor, campanha) não vão; o slug de página fica.
    const comIds = (rota: string) =>
      eventoDoErro({ tipo: 'Error', mensagem: 'x', origem: 'navegador', rota }, 1_000).transaction
    expect(comIds('/admin/contas/Xk3pQ9vT2mLw8RzN4bYc6dHf1jGs0aEu')).toBe('/admin/contas/[id]')
    expect(comIds('/campanhas/0b6f1c1e-6a2d-4f0e-9d3b-2f1a7c9e8b11/leads/42')).toBe(
      '/campanhas/[id]/leads/[id]',
    )
    expect(comIds('/vender-sites-para/dentistas')).toBe('/vender-sites-para/dentistas')
    expect(evento).not.toHaveProperty('user')
  })

  it('envia o envelope e nunca lança', async () => {
    const buscar = vi.fn(async () => new Response('{}', { status: 200 }))
    expect(
      await enviarErroAoSentry(
        DSN,
        { tipo: 'Error', mensagem: 'x', origem: 'servidor' },
        { buscar: buscar as unknown as typeof fetch },
      ),
    ).toBe(true)
    const [url, pedido] = buscar.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(
      'https://o123.ingest.us.sentry.io/api/4567/envelope/?sentry_key=chavepublica&sentry_version=7',
    )
    const [cabecalho, item, evento] = String(pedido.body)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
    expect(cabecalho.dsn).toBe(DSN)
    expect(item).toEqual({ type: 'event' })
    expect(evento.exception.values[0].value).toBe('x')

    const falha = vi.fn(async () => {
      throw new Error('rede')
    })
    expect(
      await enviarErroAoSentry(
        DSN,
        { tipo: 'Error', mensagem: 'x', origem: 'servidor' },
        { buscar: falha as unknown as typeof fetch },
      ),
    ).toBe(false)
    expect(await enviarErroAoSentry('', { tipo: 'E', mensagem: 'x', origem: 'servidor' })).toBe(
      false,
    )
  })
})
