// Cabeçalhos de segurança do `next.config.ts`: os de todas as páginas e a política de conteúdo que
// bloqueia (uma só, no site todo, já com o formulário do cartão).
import { describe, expect, it, vi } from 'vitest'

vi.mock('@opennextjs/cloudflare', () => ({ initOpenNextCloudflareForDev: () => {} }))

const { default: config, POLITICA_DE_CONTEUDO } = await import('../next.config')
const { buildCustomRoute } = await import('next/dist/lib/build-custom-route')

const diretivas = (politica: string) =>
  Object.fromEntries(
    politica.split(';').map((d) => {
      const [nome, ...valores] = d.trim().split(/\s+/)
      return [nome!, valores]
    }),
  )

/**
 * Os cabeçalhos que o caminho recebe do `next.config`, cada um com todos os valores das regras que
 * casam, pela mesma expressão que o build grava no `routes-manifest` (e o OpenNext usa).
 */
async function cabecalhosDo(caminho: string): Promise<Record<string, string[]>> {
  const regras = (await config.headers!()) ?? []
  const saida: Record<string, string[]> = {}
  for (const regra of regras) {
    const { regex } = buildCustomRoute('header', regra)
    if (!new RegExp(regex, 'i').test(caminho)) continue
    for (const h of regra.headers) (saida[h.key.toLowerCase()] ??= []).push(h.value)
  }
  return saida
}

describe('cabeçalhos de segurança', () => {
  it('uma política só, que bloqueia, em todas as respostas (inclusive no pagamento)', async () => {
    // A política vale para o documento: quem chega a `/assinar` ou às telas de vendedor por
    // navegação do App Router fica com a política da página anterior. Por isso não pode haver
    // política própria por página.
    for (const caminho of [
      '/',
      '/assinar',
      '/conversas',
      '/vendedores/contratar',
      '/api/conta/excluir',
    ]) {
      const todos = await cabecalhosDo(caminho)
      expect(todos['content-security-policy'], caminho).toEqual([POLITICA_DE_CONTEUDO])
      expect(todos['x-frame-options'], caminho).toEqual(['DENY'])
      expect(todos['x-content-type-options'], caminho).toEqual(['nosniff'])
      expect(todos['reporting-endpoints'], caminho).toEqual(['csp="/api/csp"'])
    }

    const politica = diretivas(POLITICA_DE_CONTEUDO)
    expect(politica['default-src']).toEqual(["'self'"])
    expect(politica['frame-ancestors']).toEqual(["'none'"])
    expect(politica['object-src']).toEqual(["'none'"])
    expect(politica['report-uri']).toEqual(['/api/csp'])
  })

  it('cobre o formulário do cartão (AbacatePay, Rinne, Evervault) e o CEP', () => {
    const politica = diretivas(POLITICA_DE_CONTEUDO)
    expect(politica['script-src']).toEqual(
      expect.arrayContaining([
        'https://abacatepay.com',
        'https://*.abacatepay.com',
        'https://pkgs.rinne.com.br',
        'https://*.evervault.com',
      ]),
    )
    expect(politica['frame-src']).toEqual(
      expect.arrayContaining(['https://*.abacatepay.com', 'https://*.evervault.com']),
    )
    expect(politica['connect-src']).toEqual(
      expect.arrayContaining([
        'https://*.abacatepay.com',
        'https://*.rinne.com.br',
        'https://*.evervault.com',
        'https://viacep.com.br',
        'https://brasilapi.com.br',
      ]),
    )
  })

  it('cobre os endereços que o código chama do navegador', async () => {
    const { URL_DO_ABACATEPAY_JS } = await import('./app/assinar/cartao-seguro')
    const politica = diretivas(POLITICA_DE_CONTEUDO)
    expect(politica['script-src']).toContain(new URL(URL_DO_ABACATEPAY_JS).origin)
  })
})
