import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ErroDoPedido } from '@/app/(app)/numero/pedir'
import { TrocarCartao, type DadosDaTroca } from './trocar-cartao'

const navegar = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => navegar }))

// next/script não carrega nada no jsdom: avisa que carregou, como se o abacatepay.js tivesse vindo.
vi.mock('next/script', () => ({
  default: function ScriptSimulado({ onReady }: { onReady?: () => void }) {
    useEffect(() => onReady?.(), [onReady])
    return null
  },
}))

/** abacatepay.js simulado: o cartão "digitado" no quadro vira um token de uso único. */
function abacatePaySimulado() {
  const tokenizar = vi.fn(async () => ({ token: 'ctok_novo' }))
  const criar = vi.fn((opcoes: unknown) => {
    void opcoes
    return { mount: vi.fn(async () => {}), tokenize: tokenizar, destroy: vi.fn() }
  })
  window.AbacatePay = { create: criar }
  return { criar, tokenizar }
}

function abrir(trocar: (dados: DadosDaTroca) => Promise<{ resultado: 'trocado' | 'processando' }>) {
  render(
    <TrocarCartao
      valorCentavos={100}
      chavePublica="pk_teste"
      pagador={{ nome: 'Ana Souza', email: 'ana@teste.invalid' }}
      proximaCobrancaEm={Date.UTC(2027, 0, 10, 12)}
      outrosNoCartao
      trocar={trocar}
    />,
  )
}

async function preencherETrocar(usuario: ReturnType<typeof userEvent.setup>) {
  await usuario.type(screen.getByLabelText('CPF do titular'), '529.982.247-25')
  await usuario.type(screen.getByLabelText('Celular com DDD'), '(11) 91234-5678')
  const botao = screen.getByRole('button', { name: /^(Trocar o cartão|Tentar de novo)$/ })
  await waitFor(() => expect(botao).toBeEnabled())
  await usuario.click(botao)
}

afterEach(() => {
  navegar.push.mockClear()
  delete window.AbacatePay
})

describe('trocar o cartão da assinatura', () => {
  it('gera o token com a validação de R$ 1,00 e, trocado, volta à Conta com o recado', async () => {
    const abacate = abacatePaySimulado()
    const trocar = vi.fn(async () => ({ resultado: 'trocado' as const }))
    const usuario = userEvent.setup()
    abrir(trocar)

    // O token é gerado com o valor da validação, nunca com a mensalidade.
    await waitFor(() =>
      expect(abacate.criar).toHaveBeenCalledWith(expect.objectContaining({ amount: 100 })),
    )
    await preencherETrocar(usuario)

    await waitFor(() =>
      expect(navegar.push).toHaveBeenCalledWith('/conta?cartao=trocado#assinatura'),
    )
    expect(trocar).toHaveBeenCalledWith({
      token: 'ctok_novo',
      cpf: '52998224725',
      celular: '11912345678',
    })
  })

  it('recusado: recado com o título do servidor e dá para tentar de novo', async () => {
    abacatePaySimulado()
    const trocar = vi
      .fn<(dados: DadosDaTroca) => Promise<{ resultado: 'trocado' | 'processando' }>>()
      .mockRejectedValueOnce(
        new ErroDoPedido(
          'O cartão recusou a confirmação. Nada foi cobrado.',
          402,
          {},
          {
            resultado: 'recusado',
            erro: 'O cartão recusou a confirmação. Nada foi cobrado.',
          },
        ),
      )
    const usuario = userEvent.setup()
    abrir(trocar)

    await preencherETrocar(usuario)

    const recado = await screen.findByTestId('problema-no-cartao')
    expect(recado).toHaveTextContent('O cartão recusou a confirmação')
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
    expect(navegar.push).not.toHaveBeenCalled()
  })

  it('outra troca em confirmação: diz que este cartão não foi cobrado, sem tentar de novo', async () => {
    abacatePaySimulado()
    const trocar = vi
      .fn<(dados: DadosDaTroca) => Promise<{ resultado: 'trocado' | 'processando' }>>()
      .mockRejectedValueOnce(
        new ErroDoPedido(
          'Já existe uma troca de cartão em confirmação.',
          409,
          {},
          {
            resultado: 'em_andamento',
          },
        ),
      )
    const usuario = userEvent.setup()
    abrir(trocar)

    await preencherETrocar(usuario)

    expect(await screen.findByText(/Este cartão não foi cobrado/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar de novo' })).not.toBeInTheDocument()
    expect(trocar).toHaveBeenCalledTimes(1)
  })
})
