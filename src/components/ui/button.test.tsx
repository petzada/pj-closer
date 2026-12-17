import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SendIcon } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { Button } from './button'

describe('botão carregando', () => {
  it('trava, avisa com aria-busy e mantém o rótulo como nome do botão', () => {
    render(<Button carregando>Salvar</Button>)

    const botao = screen.getByRole('button', { name: 'Salvar' })
    expect(botao).toBeDisabled()
    expect(botao).toHaveAttribute('aria-busy', 'true')
    // O rótulo continua no layout (segura a largura) e o girador vem por cima, fora da leitura.
    expect(botao.querySelector('[data-slot="rotulo-do-botao"]')).toHaveTextContent('Salvar')
    const girador = botao.querySelector('[data-slot="girador-do-botao"]')
    expect(girador).toHaveAttribute('aria-hidden', 'true')
    expect(girador?.querySelector('svg')).toHaveClass('animate-spin')
  })

  it('só com `true`, não troca o texto por "Um instante…" nem por "Carregando"', () => {
    render(<Button carregando>Criar campanha</Button>)

    expect(screen.getByRole('button')).toHaveTextContent(/^Criar campanha$/)
  })

  it('com o verbo, mostra o girador e o verbo no lugar do rótulo, travado', async () => {
    const aoClicar = vi.fn()
    render(
      <Button carregando="Salvando…" onClick={aoClicar}>
        Salvar anotações
      </Button>,
    )

    const botao = screen.getByRole('button', { name: 'Salvando…' })
    expect(botao).toBeDisabled()
    expect(botao).toHaveAttribute('aria-busy', 'true')
    expect(botao.querySelector('[data-slot="girador-do-botao"]')).toHaveClass('animate-spin')
    expect(botao).not.toHaveTextContent('Salvar anotações')
    await userEvent.setup().click(botao)
    expect(aoClicar).not.toHaveBeenCalled()
  })

  it('fora do carregamento sai como antes: sem aria-busy, sem girador, com clique', async () => {
    const aoClicar = vi.fn()
    render(<Button onClick={aoClicar}>Salvar</Button>)

    const botao = screen.getByRole('button', { name: 'Salvar' })
    expect(botao).toBeEnabled()
    expect(botao).not.toHaveAttribute('aria-busy')
    expect(botao.querySelector('[data-slot="girador-do-botao"]')).toBeNull()
    await userEvent.setup().click(botao)
    expect(aoClicar).toHaveBeenCalledTimes(1)
  })

  it('no botão só de ícone, o nome vem do aria-label e o ícone dá lugar ao girador', () => {
    render(
      <Button size="icon" aria-label="Enviar" carregando>
        <SendIcon aria-hidden="true" data-testid="icone" />
      </Button>,
    )

    const botao = screen.getByRole('button', { name: 'Enviar' })
    expect(botao).toBeDisabled()
    expect(botao).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('icone').closest('[data-slot="rotulo-do-botao"]')).not.toBeNull()
    expect(botao.querySelector('[data-slot="girador-do-botao"] svg')).not.toBeNull()
  })
})
