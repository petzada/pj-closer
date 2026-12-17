import { describe, expect, it } from 'vitest'
import { pedidoDaMesmaOrigem, recusaDeOutraOrigem } from './mesma-origem'

const SITE = 'https://pjcloser.com'

function pedido(metodo: string, cabecalhos: Record<string, string> = {}, url = `${SITE}/api/x`) {
  return new Request(url, { method: metodo, headers: cabecalhos })
}

describe('pedidoDaMesmaOrigem', () => {
  it('GET, HEAD e OPTIONS sempre passam', () => {
    for (const metodo of ['GET', 'HEAD', 'OPTIONS']) {
      expect(pedidoDaMesmaOrigem(pedido(metodo, { 'Sec-Fetch-Site': 'cross-site' }), SITE)).toBe(
        true,
      )
    }
  })

  it('com Sec-Fetch-Site, só same-origin passa', () => {
    expect(pedidoDaMesmaOrigem(pedido('POST', { 'Sec-Fetch-Site': 'same-origin' }), SITE)).toBe(
      true,
    )
    for (const valor of ['same-site', 'cross-site', 'none']) {
      expect(pedidoDaMesmaOrigem(pedido('POST', { 'Sec-Fetch-Site': valor }), SITE)).toBe(false)
    }
    // O Sec-Fetch-Site manda mais que o Origin.
    expect(
      pedidoDaMesmaOrigem(pedido('POST', { 'Sec-Fetch-Site': 'same-site', Origin: SITE }), SITE),
    ).toBe(false)
  })

  it('sem Sec-Fetch-Site, o Origin precisa ser o do SITE_URL ou o do próprio pedido', () => {
    expect(pedidoDaMesmaOrigem(pedido('POST', { Origin: SITE }), SITE)).toBe(true)
    expect(
      pedidoDaMesmaOrigem(pedido('POST', { Origin: 'https://outro.pjcloser.com' }), SITE),
    ).toBe(false)
    expect(pedidoDaMesmaOrigem(pedido('POST', { Origin: 'null' }), SITE)).toBe(false)
    // Desenvolvimento: o pedido chega pelo endereço do dev.
    const dev = 'https://dev.pjcloser.com'
    expect(pedidoDaMesmaOrigem(pedido('PATCH', { Origin: dev }, `${dev}/api/x`), SITE)).toBe(true)
  })

  it('sem nenhum dos dois cabeçalhos, passa (cliente que não é navegador)', () => {
    expect(pedidoDaMesmaOrigem(pedido('POST'), SITE)).toBe(true)
    expect(pedidoDaMesmaOrigem(pedido('DELETE'), undefined)).toBe(true)
  })

  it('a recusa é 403 com mensagem clara', async () => {
    const resposta = recusaDeOutraOrigem(pedido('POST', { 'Sec-Fetch-Site': 'cross-site' }), SITE)
    expect(resposta?.status).toBe(403)
    expect(((await resposta!.json()) as { erro: string }).erro).toMatch(/site do PJ Closer/)
    expect(
      recusaDeOutraOrigem(pedido('POST', { 'Sec-Fetch-Site': 'same-origin' }), SITE),
    ).toBeNull()
  })
})
