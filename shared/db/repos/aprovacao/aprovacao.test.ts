import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import { criarConversaDeTeste } from '../../testes/conversa-de-teste'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAprovacao } from './aprovacao'

describe('fila de aprovação', () => {
  it('decide uma vez só e conta as conversas aprovadas', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agente = vendedorPrincipalDa(contaId)
    const gestor = gestorPrincipalDa(contaId)
    const repo = repositorioDeAprovacao(d1, contaId)
    const c1 = await criarConversaDeTeste(d1, contaId)
    const c2 = await criarConversaDeTeste(d1, contaId)
    const a = await repo.propor(agente, c1, 'Oi!', 1)
    // Repetição (evento entregue de novo): a pendente da conversa volta, sem gravar outra.
    expect((await repo.propor(agente, c1, 'Oi!', 2)).id).toBe(a.id)
    const c = await repo.propor(agente, c2, 'Quanto custa? Depende.', 3)
    expect((await repo.pendentes(agente)).map((p) => p.id)).toEqual([a.id, c.id])

    expect(await repo.decidir(a.id, { estado: 'aprovada' }, gestor, 4)).toBe(true)
    expect(await repo.decidir(a.id, { estado: 'recusada' }, gestor, 5)).toBe(false)
    // Decidida a anterior, a conversa aceita a próxima resposta.
    const b = await repo.propor(agente, c1, 'Quinta às 10h?', 5)
    expect(b.id).not.toBe(a.id)
    expect(await repo.decidir(b.id, { estado: 'editada', textoFinal: 'Quinta?' }, gestor, 5)).toBe(
      true,
    )
    expect(await repo.decidir(c.id, { estado: 'recusada' }, gestor, 6)).toBe(true)
    expect(await repo.conversasAprovadas(agente)).toBe(1)
    expect(await repo.pendentes(agente)).toEqual([])
  })
})

testarIsolamento('fila de aprovação', {
  async semear(d1, contaA) {
    const conversa = await criarConversaDeTeste(d1, contaA)
    const proposta = await repositorioDeAprovacao(d1, contaA).propor(
      vendedorPrincipalDa(contaA),
      conversa,
      'Oi!',
      1,
    )
    return { id: proposta.id, agenteDeA: vendedorPrincipalDa(contaA) }
  },
  tentativas: {
    'ver as pendentes de A': async (d1, contaB, { agenteDeA }) =>
      repositorioDeAprovacao(d1, contaB).pendentes(agenteDeA),
    'aprovar a resposta de A': async (d1, contaB, { id }) =>
      repositorioDeAprovacao(d1, contaB).decidir(
        id,
        { estado: 'aprovada' },
        gestorPrincipalDa(contaB),
        2,
      ),
    'contar as conversas aprovadas de A': async (d1, contaB, { agenteDeA }) =>
      repositorioDeAprovacao(d1, contaB).conversasAprovadas(agenteDeA),
  },
})
