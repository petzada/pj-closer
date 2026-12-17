// Recusa de acesso com destino: os utilitários de `fetch` de Buscar e Campanhas (`buscar/pedir`) e
// de Conversas e Funil (`conversas/_componentes/cliente`) levam a pessoa ao destino em vez de
// mostrar o erro. O do Número, do onboarding e da Conta é coberto em `numero/numero.test.tsx`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { pedir as pedirDaBusca, ErroDoPedido } from '@/app/(app)/buscar/pedir'
import { buscar, enviar, ErroDaTela } from '@/app/(app)/conversas/_componentes/cliente'

import { destinoDaRecusa, sairParaODestinoDaRecusa } from './recusa'

const original = window.location
const assign = vi.fn()

beforeEach(() => {
  assign.mockClear()
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...original, assign },
  })
})
afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: original })
  vi.unstubAllGlobals()
})

function simularApi(corpo: unknown, status: number) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(corpo, { status })),
  )
}

/** O pedido fica em aberto (a página está saindo): devolve se ele terminou. */
async function terminou(pedido: Promise<unknown>): Promise<boolean> {
  let fim = false
  void pedido.then(
    () => (fim = true),
    () => (fim = true),
  )
  await new Promise((resolver) => setTimeout(resolver, 20))
  return fim
}

const SEM_ASSINATURA = { erro: 'Para continuar, você precisa de uma assinatura ativa.' }

describe('recusa de acesso com destino', () => {
  it('só aceita destino dentro do PJ Closer, em 402 e 403, e corpo que seja objeto', () => {
    expect(destinoDaRecusa(402, { destino: '/assinar' })).toBe('/assinar')
    expect(destinoDaRecusa(403, { destino: '/comecar' })).toBe('/comecar')
    expect(destinoDaRecusa(402, { destino: 'https://outro.site' })).toBeNull()
    expect(destinoDaRecusa(402, { destino: '//outro.site' })).toBeNull()
    expect(destinoDaRecusa(409, { destino: '/assinar' })).toBeNull()
    expect(destinoDaRecusa(402, null)).toBeNull()
    expect(destinoDaRecusa(402, 'texto')).toBeNull()

    expect(sairParaODestinoDaRecusa(402, { destino: '//outro.site' })).toBe(false)
    expect(assign).not.toHaveBeenCalled()
    expect(sairParaODestinoDaRecusa(403, { destino: '/comecar' })).toBe(true)
    expect(assign).toHaveBeenCalledExactlyOnceWith('/comecar')
  })

  it('Buscar e Campanhas: 402 leva a /assinar e o pedido fica em aberto', async () => {
    simularApi({ ...SEM_ASSINATURA, destino: '/assinar' }, 402)
    expect(await terminou(pedirDaBusca('/api/campanhas'))).toBe(false)
    expect(assign).toHaveBeenCalledExactlyOnceWith('/assinar')
  })

  it('Conversas e Funil: 402 na leitura e 403 na ação levam ao destino', async () => {
    simularApi({ ...SEM_ASSINATURA, destino: '/assinar' }, 402)
    expect(await terminou(buscar('/api/funil'))).toBe(false)
    expect(assign).toHaveBeenCalledExactlyOnceWith('/assinar')

    assign.mockClear()
    simularApi({ erro: 'Os termos de uso mudaram.', destino: '/comecar' }, 403)
    expect(await terminou(enviar('/api/conversas/c1/devolver'))).toBe(false)
    expect(assign).toHaveBeenCalledExactlyOnceWith('/comecar')
  })

  it('sem destino, o erro continua indo para a tela com a frase da rota', async () => {
    simularApi(SEM_ASSINATURA, 402)
    const daBusca = await pedirDaBusca('/api/busca').catch((e) => e)
    expect(daBusca).toBeInstanceOf(ErroDoPedido)
    const dasConversas = await buscar('/api/conversas?aba=abordadas').catch((e) => e)
    expect(dasConversas).toBeInstanceOf(ErroDaTela)
    expect((dasConversas as ErroDaTela).message).toMatch(/assinatura ativa/)
    expect(assign).not.toHaveBeenCalled()
  })
})
