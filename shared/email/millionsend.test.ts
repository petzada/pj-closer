// Cliente da MillionSend com respostas simuladas: nenhum teste chama a API real.
import { describe, expect, it, vi } from 'vitest'
import { ErroDoEmail } from '../contratos/email'
import { htmlDoTexto } from './modelo-html'
import { provedorDeEmailDoAmbiente } from './index'
import { criarProvedorMillionSend } from './millionsend'

function simular(resposta: () => Response | Promise<Response>) {
  return vi.fn<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
    resposta(),
  )
}

const EMAIL = {
  para: 'cliente@exemplo.invalid',
  assunto: 'Assunto',
  texto: 'Corpo',
  responderPara: 'suporte@exemplo.invalid',
  chaveDeIdempotencia: 'pj-closer-email-1',
}

describe('MillionSend', () => {
  it('manda o e-mail no formato da API e devolve o id', async () => {
    const pedir = simular(() => Response.json({ id: 'uuid-1' }))
    const provedor = criarProvedorMillionSend({
      apiKey: 'ms_chave_de_teste',
      remetente: 'PJ Closer <suporte@pjcloser.com>',
      fetch: pedir as unknown as typeof fetch,
    })

    expect(await provedor.enviar(EMAIL)).toEqual({ idNoProvedor: 'uuid-1' })

    const [url, init] = pedir.mock.calls[0]
    expect(url).toBe('https://api.millionsend.com/emails')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer ms_chave_de_teste',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'pj-closer-email-1',
    })
    expect(JSON.parse(init?.body as string)).toEqual({
      from: 'PJ Closer <suporte@pjcloser.com>',
      to: 'cliente@exemplo.invalid',
      subject: 'Assunto',
      text: 'Corpo',
      html: htmlDoTexto('Corpo', { titulo: 'Assunto' }),
      reply_to: 'suporte@exemplo.invalid',
    })
  })

  it('todo e-mail vai com o texto e o HTML gerado dele (para medir abertura e clique)', async () => {
    const pedir = simular(() => Response.json({ id: 'uuid-2' }))
    const provedor = criarProvedorMillionSend({
      apiKey: 'ms_x',
      remetente: 'PJ Closer <suporte@pjcloser.com>',
      fetch: pedir as unknown as typeof fetch,
    })
    const texto = 'Oi, <Ana> & cia.\n\nVeja: https://pjcloser.com/app\n--\nRodapé'
    await provedor.enviar({ para: 'a@exemplo.invalid', assunto: 'A', texto })
    const corpo = JSON.parse(pedir.mock.calls[0][1]?.body as string) as Record<string, string>
    expect(corpo.text).toBe(texto)
    expect(corpo.html).toBe(htmlDoTexto(texto, { titulo: 'A' }))
    expect(corpo.html).toContain('&lt;Ana&gt; &amp; cia.')
    expect(corpo.html).toContain('<a href="https://pjcloser.com/app"')
  })

  it('recusa definitiva (422, 403) não se repete; cota (429), 5xx e rede se repetem', async () => {
    const com = (resposta: () => Response | Promise<Response>) =>
      criarProvedorMillionSend({
        apiKey: 'ms_x',
        remetente: 'PJ Closer <suporte@pjcloser.com>',
        fetch: simular(resposta) as unknown as typeof fetch,
      })
    const erroDe = async (resposta: () => Response | Promise<Response>) =>
      com(resposta)
        .enviar(EMAIL)
        .then(
          () => null,
          (erro: unknown) => erro as ErroDoEmail,
        )

    const invalido = await erroDe(() =>
      Response.json(
        { statusCode: 422, name: 'validation_error', message: 'to inválido' },
        { status: 422 },
      ),
    )
    expect(invalido).toBeInstanceOf(ErroDoEmail)
    expect(invalido).toMatchObject({ codigo: 'recusado', status: 422, tentarDeNovo: false })
    expect(invalido?.message).toContain('validation_error: to inválido')

    expect(await erroDe(() => new Response('', { status: 403 }))).toMatchObject({
      codigo: 'recusado',
    })
    // Destinatário na lista de supressão da MillionSend (#257): desfecho próprio, sem repetir.
    expect(
      await erroDe(() =>
        Response.json(
          {
            statusCode: 422,
            name: 'all_recipients_suppressed',
            message: 'All recipients are suppressed',
          },
          { status: 422 },
        ),
      ),
    ).toMatchObject({ codigo: 'suprimido', status: 422, tentarDeNovo: false })
    expect(await erroDe(() => new Response('', { status: 429 }))).toMatchObject({
      codigo: 'temporario',
      tentarDeNovo: true,
    })
    // A tentativa anterior com a mesma chave ainda está em andamento: tenta de novo mais tarde.
    expect(
      await erroDe(() =>
        Response.json(
          {
            statusCode: 409,
            name: 'concurrent_idempotent_requests',
            message: 'A request with this idempotency key is still processing',
          },
          { status: 409 },
        ),
      ),
    ).toMatchObject({ codigo: 'temporario', status: 409, tentarDeNovo: true })
    // A mesma chave com outro corpo é recusa de verdade.
    expect(
      await erroDe(() =>
        Response.json(
          { statusCode: 409, name: 'invalid_idempotent_request', message: 'Idempotency conflict' },
          { status: 409 },
        ),
      ),
    ).toMatchObject({ codigo: 'recusado', tentarDeNovo: false })
    expect(await erroDe(() => new Response('', { status: 503 }))).toMatchObject({
      codigo: 'temporario',
    })
    expect(
      await erroDe(() => {
        throw new TypeError('rede fora')
      }),
    ).toMatchObject({ codigo: 'temporario' })
  })

  it('a mensagem de erro nunca traz a chave', async () => {
    const provedor = criarProvedorMillionSend({
      apiKey: 'ms_segredo',
      remetente: 'PJ Closer <suporte@pjcloser.com>',
      fetch: simular(() => new Response('nada', { status: 401 })) as unknown as typeof fetch,
    })
    const erro = await provedor.enviar(EMAIL).catch((e: Error) => e)
    expect((erro as Error).message).not.toContain('ms_segredo')
  })
})

describe('provedor do ambiente', () => {
  it('sem a chave ou sem o remetente, falha com mensagem clara', () => {
    expect(() => provedorDeEmailDoAmbiente({ EMAIL_REMETENTE: 'G <g@pjcloser.com>' })).toThrow(
      /MILLIONSEND_API_KEY/,
    )
    expect(() => provedorDeEmailDoAmbiente({ MILLIONSEND_API_KEY: ' ' })).toThrow(
      /MILLIONSEND_API_KEY/,
    )
    expect(() => provedorDeEmailDoAmbiente({ MILLIONSEND_API_KEY: 'ms_x' })).toThrow(
      /EMAIL_REMETENTE/,
    )
    try {
      provedorDeEmailDoAmbiente({})
    } catch (erro) {
      expect(erro).toMatchObject({ codigo: 'sem_configuracao', tentarDeNovo: false })
    }
    expect(
      provedorDeEmailDoAmbiente({
        MILLIONSEND_API_KEY: 'ms_x',
        EMAIL_REMETENTE: 'PJ Closer <suporte@pjcloser.com>',
      }),
    ).toHaveProperty('enviar')
  })
})
