import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeWebhooks } from './webhooks'

const WEBHOOK = {
  url: 'https://exemplo.invalid/gancho',
  segredoCifrado: 'cifrado-de-teste',
  eventos: ['desfecho_criado' as const],
}

describe('webhooks', () => {
  it('o evento repetido não duplica a entrega; só entra em quem o assina', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeWebhooks(d1, contaId)
    await repo.cadastrar(WEBHOOK, 1)
    await repo.cadastrar({ ...WEBHOOK, eventos: ['resultado_marcado'] }, 1)
    expect(await repo.enfileirar('desfecho_criado', 'desfecho:d1', { id: 'd1' }, 10)).toBe(1)
    expect(await repo.enfileirar('desfecho_criado', 'desfecho:d1', { id: 'd1' }, 11)).toBe(0)
    expect(await repo.entregasVencidas(9)).toEqual([])
    expect((await repo.entregasVencidas(10)).map((e) => e.chave)).toEqual(['desfecho:d1'])
  })
})

testarIsolamento('webhooks', {
  async semear(d1, contaA) {
    const repo = repositorioDeWebhooks(d1, contaA)
    const webhook = await repo.cadastrar(WEBHOOK, 1)
    await repo.enfileirar('desfecho_criado', 'desfecho:a', { id: 'a' }, 1)
    return { id: webhook.id }
  },
  tentativas: {
    'listar os webhooks de A': async (d1, contaB) => repositorioDeWebhooks(d1, contaB).listar(),
    'ver as entregas de A': async (d1, contaB) =>
      repositorioDeWebhooks(d1, contaB).entregasVencidas(Number.MAX_SAFE_INTEGER),
    'remover o webhook de A': async (d1, contaB, { id }) =>
      repositorioDeWebhooks(d1, contaB).remover(id),
  },
})
