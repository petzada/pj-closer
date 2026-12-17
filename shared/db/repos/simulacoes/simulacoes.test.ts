import { expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeSimulacoes } from './simulacoes'

const simulacaoDe = (contaId: Parameters<typeof vendedorPrincipalDa>[0], variacao: number) => ({
  vendedorId: vendedorPrincipalDa(contaId),
  cnpj: '12345678000100',
  nomeDaEmpresa: 'Metalúrgica Fictícia',
  falas: [{ autor: 'agente' as const, texto: 'Oi!' }],
  variacao,
})

it('a última simulação é a mais nova', async () => {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1)
  const repo = repositorioDeSimulacoes(d1, contaId)
  await repo.gravar(simulacaoDe(contaId, 1), 1)
  await repo.gravar(simulacaoDe(contaId, 2), 2)
  expect((await repo.ultima(vendedorPrincipalDa(contaId)))?.variacao).toBe(2)
})

testarIsolamento('simulações', {
  async semear(d1, contaA) {
    await repositorioDeSimulacoes(d1, contaA).gravar(simulacaoDe(contaA, 1), 1)
    return { agenteDeA: vendedorPrincipalDa(contaA) }
  },
  tentativas: {
    'ler a simulação de A': async (d1, contaB, { agenteDeA }) =>
      repositorioDeSimulacoes(d1, contaB).ultima(agenteDeA),
  },
})
