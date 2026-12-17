import { describe, expect, it } from 'vitest'
import { lerSite, MINIMO_DO_TEXTO_DO_SITE, normalizarSite, textoDoHtml } from './site'

const TEXTO_LONGO =
  'Contabilidade e folha de pagamento para indústrias pequenas da região. '.repeat(4)

function respostaHtml(html: string, status = 200, tipo = 'text/html; charset=utf-8') {
  return new Response(html, { status, headers: { 'content-type': tipo } })
}

describe('normalizarSite', () => {
  it('aceita domínio sem protocolo, endereço completo e Instagram', () => {
    expect(normalizarSite('contabil.exemplo.com.br')).toEqual({
      url: 'https://contabil.exemplo.com.br/',
      instagram: false,
    })
    expect(normalizarSite('http://contabil.exemplo.com.br/sobre#time')?.url).toBe(
      'http://contabil.exemplo.com.br/sobre',
    )
    expect(normalizarSite('@contabil.exemplo')).toEqual({
      url: 'https://www.instagram.com/contabil.exemplo/',
      instagram: true,
    })
    expect(normalizarSite('instagram.com/contabil')?.instagram).toBe(true)
  })

  it('recusa rede interna, endereço numérico, outro protocolo e texto solto', () => {
    for (const ruim of [
      'localhost',
      'http://localhost:8787',
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://intranet/',
      'ftp://exemplo.com.br',
      'https://usuario:senha@exemplo.com.br',
      'https://exemplo.com.br:8443',
      'minha empresa',
      '',
    ]) {
      expect(normalizarSite(ruim), ruim).toBeNull()
    }
  })
})

describe('textoDoHtml', () => {
  it('fica com o título, as descrições e o texto visível, sem scripts nem estilos', () => {
    const texto = textoDoHtml(`<html><head><title>Contábil Exemplo &amp; Cia</title>
      <meta name="description" content="Contabilidade para indústrias">
      <style>.x{color:red}</style><script>alert('oi')</script></head>
      <body><h1>Folha e impostos</h1><p>Atendemos Campinas&nbsp;e região.</p><!-- nada --></body></html>`)
    expect(texto).toContain('Contábil Exemplo & Cia')
    expect(texto).toContain('Contabilidade para indústrias')
    expect(texto).toContain('Folha e impostos')
    expect(texto).toContain('Atendemos Campinas e região.')
    expect(texto).not.toContain('alert')
    expect(texto).not.toContain('color')
  })
})

describe('lerSite', () => {
  const site = normalizarSite('contabil.exemplo.com.br')!

  it('devolve o texto da página', async () => {
    const lido = await lerSite(site, {
      fetch: async () => respostaHtml(`<body><p>${TEXTO_LONGO}</p></body>`),
    })
    expect(lido.ok && lido.texto.length).toBeGreaterThanOrEqual(MINIMO_DO_TEXTO_DO_SITE)
  })

  it('fora do ar: erro do servidor, falha de rede e tempo esgotado', async () => {
    expect(await lerSite(site, { fetch: async () => respostaHtml('', 503) })).toEqual({
      ok: false,
      motivo: 'fora_do_ar',
    })
    expect(
      await lerSite(site, {
        fetch: async () => {
          throw new TypeError('rede')
        },
      }),
    ).toEqual({ ok: false, motivo: 'fora_do_ar' })
    const parado = await lerSite(site, {
      tempoLimiteMs: 20,
      fetch: (_url, init) =>
        new Promise((_, rejeitar) =>
          init?.signal?.addEventListener('abort', () => rejeitar(new Error('abortado'))),
        ),
    })
    expect(parado).toEqual({ ok: false, motivo: 'fora_do_ar' })
  })

  it('sem texto: página vazia ou arquivo que não é página', async () => {
    expect(
      await lerSite(site, { fetch: async () => respostaHtml('<body><div id="app"></div></body>') }),
    ).toEqual({ ok: false, motivo: 'sem_texto' })
    expect(
      await lerSite(site, { fetch: async () => respostaHtml('%PDF', 200, 'application/pdf') }),
    ).toEqual({ ok: false, motivo: 'sem_texto' })
  })
})
