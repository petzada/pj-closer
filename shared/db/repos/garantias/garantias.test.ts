import { expect, it } from 'vitest'
import { DIA_MS } from '../../../contratos/tempo'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeGarantias } from './garantias'

const ABERTURA = { assinaturaId: null, pagamentoId: null, inicioEm: 0, fimEm: 30 * DIA_MS }

it('uma garantia por conta; o prazo do pedido é 7 dias depois do fim do mês', async () => {
  const d1 = bancoDeTeste()
  const contaId = await criarContaDeTeste(d1)
  const repo = repositorioDeGarantias(d1, contaId)
  const aberta = await repo.abrir(ABERTURA, 1)
  expect(aberta).toMatchObject({ estado: 'em_andamento', pedirAte: 37 * DIA_MS })
  expect((await repo.abrir({ ...ABERTURA, fimEm: 99 }, 2)).id).toBe(aberta.id)

  const condicoes = {
    icpAprovado: true,
    numeroConectado: true,
    agendaConectada: true,
    abordadas: 312,
  }
  expect(await repo.atualizar({ condicoes, estado: 'cumprida' }, 3)).toBe(true)
  expect(await repo.obter()).toMatchObject({ condicoes, estado: 'cumprida' })
})

testarIsolamento('garantias', {
  async semear(d1, contaA) {
    await repositorioDeGarantias(d1, contaA).abrir(ABERTURA, 1)
    return {}
  },
  tentativas: {
    'ler a garantia de A': async (d1, contaB) => repositorioDeGarantias(d1, contaB).obter(),
    'mudar a garantia de A': async (d1, contaB) =>
      repositorioDeGarantias(d1, contaB).atualizar({ estado: 'pedida', pedidaEm: 2 }, 2),
  },
})
