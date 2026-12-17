// O vendedor escolhido no pedido só vale conferido contra a conta da sessão (seção 16).
import { describe, expect, it, vi } from 'vitest'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste } from '@shared/db/testes/isolamento'
import { criarAdicional } from '@shared/vendedores/testes/apoio'

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))

const { vendedorAtual, vendedorDaConta } = await import('./vendedor-atual')

describe('vendedor atual: sempre conferido contra a conta da sessão', () => {
  it('vendedor de outra conta não vale: null na rota, o principal na tela', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const deA = await criarAdicional(d1, contaA)

    expect((await vendedorDaConta(d1, contaA, deA))?.id).toBe(deA)
    expect(await vendedorDaConta(d1, contaB, deA)).toBeNull()
    expect(await vendedorDaConta(d1, contaB, vendedorPrincipalDa(contaA))).toBeNull()
    expect(await vendedorDaConta(d1, contaB, "x' or 1=1 --")).toBeNull()
    expect((await vendedorAtual(d1, contaB, deA)).id).toBe(vendedorPrincipalDa(contaB))
  })
})
