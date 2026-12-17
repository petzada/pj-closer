// Resposta certa com corpo ilegível: vira erro da tela, nunca um `null` que a
// lista de conversas leria como página.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buscar, ErroDaTela } from './cliente'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buscar', () => {
  it('recusa uma resposta 200 cujo corpo não é JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 200 })),
    )
    await expect(buscar('/api/conversas?aba=abordadas')).rejects.toBeInstanceOf(ErroDaTela)
  })
})
