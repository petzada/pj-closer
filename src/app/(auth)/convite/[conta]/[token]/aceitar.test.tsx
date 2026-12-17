// O botão "Aceitar convite" não pode ficar travado em "Aceitando…" quando a rota recusa (409):
// a frase aparece e o botão volta (correção da revisão do PR #125).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

const navegacao = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => navegacao }))

import { AceitarConvite } from './aceitar'

const DESTINOS = { responsavel: '/convite/boas-vindas', gestor: '/inicio' }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('botão Aceitar convite', () => {
  it('no 409 mostra a frase, destrava o botão e recarrega a página', async () => {
    const frase = 'Esse login já está na equipe de outra conta do PJ Closer.'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ resultado: 'login_em_outra_conta', erro: frase }, { status: 409 }),
      ),
    )
    render(<AceitarConvite conta="conta-1" token="t" destinos={DESTINOS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(frase)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Aceitar convite' })).toBeEnabled(),
    )
    expect(navegacao.refresh).toHaveBeenCalled()
    expect(navegacao.replace).not.toHaveBeenCalled()
  })

  it('aceito, segue para o destino do papel', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ resultado: 'aceito', papel: 'gestor' })),
    )
    render(<AceitarConvite conta="conta-1" token="t" destinos={DESTINOS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }))
    await waitFor(() => expect(navegacao.replace).toHaveBeenCalledWith('/inicio'))
  })
})
