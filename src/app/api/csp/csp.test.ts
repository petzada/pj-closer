import { describe, expect, it, vi } from 'vitest'
import { receberRelatorioDeCsp, TAMANHO_MAXIMO_DO_RELATORIO, TETO_DE_RELATORIOS } from './tratador'

const post = (corpo: unknown) =>
  new Request('https://pj-closer.teste/api/csp', {
    method: 'POST',
    body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
  })

describe('POST /api/csp', () => {
  it('registra diretiva, origem e caminho dos dois formatos, sem consulta nem caminho do bloqueado', async () => {
    const registrar = vi.fn()
    const deps = { agora: 1_000, registrar }
    await receberRelatorioDeCsp(
      post({
        'csp-report': {
          'document-uri': 'https://pjcloser.com/assinar?cupom=ana@teste.com',
          'violated-directive': 'script-src-elem',
          'effective-directive': 'script-src-elem',
          'blocked-uri': 'https://malicioso.exemplo/roubar.js?cartao=1',
        },
      }),
      deps,
    )
    const resposta = await receberRelatorioDeCsp(
      post([
        {
          type: 'csp-violation',
          body: {
            documentURL: 'https://pjcloser.com/convite/ana-x7k2',
            effectiveDirective: 'connect-src',
            blockedURL: 'https://outro.exemplo/api',
            disposition: 'enforce',
          },
        },
        { type: 'deprecation', body: { id: 'x' } },
      ]),
      deps,
    )
    expect(resposta.status).toBe(204)
    expect(registrar.mock.calls.map(([v]) => v)).toEqual([
      {
        diretiva: 'script-src-elem',
        bloqueado: 'https://malicioso.exemplo',
        pagina: '/assinar',
        modo: 'enforce',
      },
      {
        diretiva: 'connect-src',
        bloqueado: 'https://outro.exemplo',
        pagina: '/convite/:x',
        modo: 'enforce',
      },
    ])
    expect(JSON.stringify(registrar.mock.calls)).not.toMatch(/ana@teste|cartao=1|x7k2/)

    await receberRelatorioDeCsp(post('lixo'), deps)
    await receberRelatorioDeCsp(
      post({
        'csp-report': {
          'effective-directive': 'img-src',
          x: 'x'.repeat(TAMANHO_MAXIMO_DO_RELATORIO),
        },
      }),
      deps,
    )
    expect(registrar).toHaveBeenCalledTimes(2)
  })

  it('para de registrar depois do teto', async () => {
    const registrar = vi.fn()
    const relatorio = { 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'data' } }
    for (let i = 0; i < TETO_DE_RELATORIOS + 10; i++) {
      await receberRelatorioDeCsp(post(relatorio), { agora: 1_000, registrar })
    }
    expect(registrar.mock.calls.length).toBeLessThanOrEqual(TETO_DE_RELATORIOS)
  })
})
