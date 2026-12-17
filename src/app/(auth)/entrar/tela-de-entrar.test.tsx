import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { clienteDeLogin } from '@/lib/login-cliente'
import { TelaDeEntrar } from './tela-de-entrar'

vi.mock('@/lib/login-cliente', () => ({
  clienteDeLogin: { signIn: { social: vi.fn() } },
}))

// O celular e o computador ficam os dois no HTML (o CSS esconde um deles), então cada texto aparece
// mais de uma vez.
describe('tela de entrar', () => {
  it('promete o vendedor e não fala de preço nem de convite', () => {
    render(<TelaDeEntrar destino="/inicio" />)
    expect(screen.getAllByRole('heading', { level: 1 })[0]).toHaveTextContent(
      'Seu vendedor no WhatsApp',
    )
    expect(document.body).not.toHaveTextContent('R$')
    expect(document.body).not.toHaveTextContent('Convite')
    expect(screen.getAllByRole('button', { name: 'Entrar com Google' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: 'termos de uso' })[0]).toHaveAttribute(
      'href',
      '/termos',
    )
  })

  it('quem teve o acesso removido vê o aviso e ainda pode entrar com outra conta', () => {
    render(<TelaDeEntrar destino="/inicio" aviso="Seu acesso a esta conta foi removido." />)
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(
      'Seu acesso a esta conta foi removido.',
    )
    expect(screen.getAllByRole('button', { name: 'Entrar com Google' })[0]).toBeEnabled()
  })

  it('se o Google não abre, avisa embaixo do botão e deixa tentar de novo', async () => {
    vi.mocked(clienteDeLogin.signIn.social).mockResolvedValue({
      data: null,
      error: { status: 500 },
    } as never)
    render(<TelaDeEntrar destino="/inicio" />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Entrar com Google' })[0]!)
    expect((await screen.findAllByRole('alert'))[0]).toHaveTextContent(
      'Não deu para entrar. Tente de novo.',
    )
    for (const botao of screen.getAllByRole('button', { name: 'Entrar com Google' })) {
      expect(botao).toBeEnabled()
    }
  })
})
