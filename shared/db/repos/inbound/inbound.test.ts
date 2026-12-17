import { expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeInbound } from './inbound'

const entradaDe = (contaId: IdConta) => ({
  vendedorId: vendedorPrincipalDa(contaId),
  canal: 'whatsapp' as const,
  conversaId: null,
  leadId: null,
  telefone: '5511900000001',
  recebidaEm: 100,
})

it('a primeira resposta marca a entrada; a segunda não muda o tempo', async () => {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1)
  const repo = repositorioDeInbound(d1, contaId)
  const entrada = await repo.registrar(entradaDe(contaId), 100)
  expect(await repo.marcarRespondida(entrada.id, 120)).toBe(true)
  expect(await repo.marcarRespondida(entrada.id, 500)).toBe(false)
  expect((await repo.listar())[0]).toMatchObject({ estado: 'respondida', respondidaEm: 120 })
})

testarIsolamento('entradas inbound', {
  async semear(d1, contaA) {
    const entrada = await repositorioDeInbound(d1, contaA).registrar(entradaDe(contaA), 1)
    return { id: entrada.id }
  },
  tentativas: {
    'listar as entradas de A': async (d1, contaB) => repositorioDeInbound(d1, contaB).listar(),
    'marcar a entrada de A como respondida': async (d1, contaB, { id }) =>
      repositorioDeInbound(d1, contaB).marcarRespondida(id, 2),
  },
})
