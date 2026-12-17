import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SituacaoDaExclusaoNaTela } from '@/app/api/conta/excluir/_lib/tratadores'
import { ExcluirConta } from './excluir-conta'

const LIVRE: SituacaoDaExclusaoNaTela = {
  podeExcluir: true,
  fundador: false,
  pendencias: [],
  exclusaoPedidaEm: null,
  confirmacao: 'EXCLUIR',
}

/** Simula `/api/conta/excluir`: o GET devolve a situação e o POST, a resposta combinada. */
function simularApi(
  situacao: SituacaoDaExclusaoNaTela,
  pedido: { corpo: unknown; status?: number },
) {
  const api = vi.fn(async (...[, opcoes]: [string, RequestInit?]) =>
    opcoes?.method === 'POST'
      ? Response.json(pedido.corpo, { status: pedido.status ?? 200 })
      : Response.json(situacao),
  )
  vi.stubGlobal('fetch', api)
  return api
}

function Folha({ aoAbrirAssinatura = vi.fn() }: { aoAbrirAssinatura?: () => void }) {
  return (
    // Cada teste com a sua memória: a situação de um não vaza para o outro.
    <SWRConfig value={{ provider: () => new Map() }}>
      <ExcluirConta
        aoFechar={vi.fn()}
        aoTrabalhar={vi.fn()}
        aoAbrirAssinatura={aoAbrirAssinatura}
        aoVerVendedores={vi.fn()}
      />
    </SWRConfig>
  )
}

const original = window.location

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'location', { configurable: true, value: original })
})

describe('excluir minha conta', () => {
  it('com pendência não há botão de excluir: mostra o que falta e leva ao cancelamento', async () => {
    const aoAbrirAssinatura = vi.fn()
    simularApi(
      {
        ...LIVRE,
        podeExcluir: false,
        pendencias: [
          {
            motivo: 'assinatura',
            mensagem: 'Cancele a assinatura antes de excluir a conta.',
            destino: '/conta',
          },
        ],
      },
      { corpo: {} },
    )
    render(<Folha aoAbrirAssinatura={aoAbrirAssinatura} />)

    expect(await screen.findByText('Cancele a assinatura antes de excluir a conta.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Excluir minha conta/ })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar a assinatura' }))
    expect(aoAbrirAssinatura).toHaveBeenCalledOnce()
  })

  it('o botão só acende com EXCLUIR digitado; depois do pedido aceito, sai para o destino', async () => {
    const assign = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign },
    })
    const api = simularApi(LIVRE, {
      corpo: { ok: true, exclusaoPedidaEm: 1, destino: '/' },
    })
    const usuario = userEvent.setup()
    render(<Folha />)

    const botao = await screen.findByRole('button', { name: 'Excluir minha conta para sempre' })
    expect(botao).toBeDisabled()
    expect(screen.getByText(/O período que você já pagou se perde/)).toBeVisible()
    expect(screen.getByText(/não tem como\s+desfazer/)).toBeVisible()

    const campo = screen.getByLabelText('Para confirmar, digite EXCLUIR')
    await usuario.type(campo, 'excluir')
    expect(botao).toBeDisabled()
    // Com Enter no campo também não sai nada.
    await usuario.type(campo, '{Enter}')
    expect(api).toHaveBeenCalledTimes(1)

    await usuario.clear(campo)
    await usuario.type(campo, 'EXCLUIR')
    expect(botao).toBeEnabled()
    await usuario.click(botao)

    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/'))
    const [, pedido] = api.mock.calls.at(-1) ?? []
    expect(pedido?.method).toBe('POST')
    expect(JSON.parse(String(pedido?.body))).toEqual({ confirmacao: 'EXCLUIR' })
  })

  it('pendência que surge ao confirmar devolve a folha para o que falta, sem sair', async () => {
    const pendencias = [
      {
        motivo: 'vendedor_adicional',
        mensagem: 'Remova os vendedores adicionais pagos antes de excluir a conta.',
        destino: '/vendedores',
      },
    ]
    simularApi(LIVRE, { status: 409, corpo: { erro: pendencias[0].mensagem, pendencias } })
    const usuario = userEvent.setup()
    render(<Folha />)

    await usuario.type(await screen.findByLabelText('Para confirmar, digite EXCLUIR'), 'EXCLUIR')
    await usuario.click(screen.getByRole('button', { name: 'Excluir minha conta para sempre' }))

    expect(await screen.findByText(/Ainda não deu para excluir/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ver os vendedores' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Excluir minha conta/ })).toBeNull()
  })

  it('pedido sem resposta: relê a situação e sai se a exclusão foi gravada; senão não afirma nada', async () => {
    const assign = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign },
    })
    // 1ª leitura: livre. POST: a rede cai. Releitura: sem resposta; na 2ª tentativa, 401.
    let leituras = 0
    const api = vi.fn(async (...[, opcoes]: [string, RequestInit?]) => {
      if (opcoes?.method === 'POST') throw new TypeError('rede')
      leituras += 1
      if (leituras === 1) return Response.json(LIVRE)
      if (leituras === 2) throw new TypeError('rede')
      return Response.json({ erro: 'Entre de novo.' }, { status: 401 })
    })
    vi.stubGlobal('fetch', api)
    const usuario = userEvent.setup()
    render(<Folha />)

    await usuario.type(await screen.findByLabelText('Para confirmar, digite EXCLUIR'), 'EXCLUIR')
    const botao = screen.getByRole('button', { name: 'Excluir minha conta para sempre' })
    await usuario.click(botao)
    expect(
      await screen.findByText(/Não foi possível confirmar se a exclusão foi pedida/),
    ).toBeVisible()
    expect(screen.queryByText(/continua como estava/)).toBeNull()
    expect(assign).not.toHaveBeenCalled()

    await usuario.click(botao)
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/'))
  })
})
