import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeCadencia, type NovoPasso } from './cadencia'

const PASSOS: NovoPasso[] = [
  { canal: 'whatsapp', tipo: 'abertura', esperaDias: 0, texto: null },
  { canal: 'whatsapp', tipo: 'retomada', esperaDias: 3, texto: null },
  { canal: 'whatsapp', tipo: 'retomada', esperaDias: 5, texto: 'Lembra da conversa?' },
]

describe('cadência', () => {
  it('definir troca a cadência inteira, na ordem da lista', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeCadencia(d1, contaId)
    const agente = vendedorPrincipalDa(contaId)
    await repo.definir(agente, PASSOS, 1)
    await repo.definir(agente, PASSOS.slice(0, 2), 2)
    expect((await repo.doAgente(agente)).map((p) => [p.ordem, p.tipo, p.esperaDias])).toEqual([
      [1, 'abertura', 0],
      [2, 'retomada', 3],
    ])
    await repo.definir(agente, [], 3)
    expect(await repo.doAgente(agente)).toEqual([])
  })
})

testarIsolamento('cadência', {
  async semear(d1, contaA) {
    await repositorioDeCadencia(d1, contaA).definir(vendedorPrincipalDa(contaA), PASSOS, 1)
    return { agenteDeA: vendedorPrincipalDa(contaA) }
  },
  tentativas: {
    'ler a cadência do agente de A': async (d1, contaB, { agenteDeA }) =>
      repositorioDeCadencia(d1, contaB).doAgente(agenteDeA),
    'apagar a cadência do agente de A': async (d1, contaB, { agenteDeA }) => {
      await repositorioDeCadencia(d1, contaB).definir(agenteDeA, [], 2)
      return null
    },
  },
})
