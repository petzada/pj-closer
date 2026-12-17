import { describe, expect, it } from 'vitest'

import { destinoDoLogin, loginComConvite, loginComLinkCurto } from './destino'

describe('destino do login', () => {
  it('sem pedido, vai ao padrão', () => {
    expect(destinoDoLogin(undefined, '/inicio')).toBe('/inicio')
  })

  it('aceita a assinatura e o link curto de uma conversa', () => {
    expect(destinoDoLogin('/assinar', '/inicio')).toBe('/assinar')
    expect(destinoDoLogin('/parceiros/pedido', '/inicio')).toBe('/inicio')
    expect(destinoDoLogin('/c/0a1b2c3d4e', '/inicio')).toBe('/c/0a1b2c3d4e')
    expect(destinoDoLogin(['/c/0a1b2c3d4e', '/assinar'], '/inicio')).toBe('/c/0a1b2c3d4e')
  })

  it('recusa endereço livre, inclusive os que começam parecidos com o link curto', () => {
    for (const pedido of [
      'https://exemplo.com',
      '//exemplo.com',
      '/conta',
      '/parceiros/painel',
      '/c/',
      '/c/abc/../../admin',
      '/c/abc?x=1',
      '/c/abc%2F..',
      '/c//exemplo.com',
    ]) {
      expect(destinoDoLogin(pedido, '/inicio'), pedido).toBe('/inicio')
    }
  })

  it('monta o login que volta ao link curto, e ignora código fora do formato', () => {
    expect(loginComLinkCurto('/entrar', '0a1b2c3d4e')).toBe('/entrar?destino=%2Fc%2F0a1b2c3d4e')
    expect(loginComLinkCurto('/entrar', '../admin')).toBe('/entrar')
  })

  it('volta ao link do convite, e só no formato dele', () => {
    const convite = `/convite/conta-1/${'a'.repeat(43)}`
    expect(destinoDoLogin(convite, '/inicio')).toBe(convite)
    expect(loginComConvite('/entrar', convite)).toBe(
      `/entrar?destino=${encodeURIComponent(convite)}`,
    )
    for (const pedido of [
      '/convite/conta-1/curto',
      `/convite/../admin/${'a'.repeat(43)}`,
      `/convite/conta-1/${'a'.repeat(43)}/x`,
      `/convite//exemplo.com/${'a'.repeat(43)}`,
    ]) {
      expect(destinoDoLogin(pedido, '/inicio'), pedido).toBe('/inicio')
      expect(loginComConvite('/entrar', pedido), pedido).toBe('/entrar')
    }
  })
})
