import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import { criarConversaDeTeste } from '../../testes/conversa-de-teste'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { global } from '../../dono'
import { configuracoes } from '../../esquema'
import {
  CHAVE_DA_APROVACAO_INICIAL,
  CONVERSAS_DA_APROVACAO_INICIAL,
  INTERVALO_DOS_AVISOS_MS,
  pendentesParaAvisar,
  repositorioDeAprovacao,
} from './aprovacao'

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
    'ler a resposta de A': async (d1, contaB, { id }) =>
      repositorioDeAprovacao(d1, contaB).obter(id),
    'reservar o aviso de A': async (d1, contaB, { id }) =>
      repositorioDeAprovacao(d1, contaB).reservarAviso(id, 0, 2),
    'expirar a resposta de A': async (d1, contaB, { id }) =>
      repositorioDeAprovacao(d1, contaB).expirar(id, 2),
    'liberar o agente de A': async (d1, contaB, { agenteDeA }) =>
      repositorioDeAprovacao(d1, contaB).liberar(agenteDeA, 2),
  },
})

describe('fila de aprovação: chave, avisos e liberação (E5.3)', () => {
  it('com chave, a repetição devolve a mesma e a mensagem nova expira a velha', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agente = vendedorPrincipalDa(contaId)
    const repo = repositorioDeAprovacao(d1, contaId)
    const conversa = await criarConversaDeTeste(d1, contaId)
    const a = await repo.propor(agente, conversa, 'Oi!', 1, `aprovar:${contaId}-m1`)
    expect(a.id).toBe(`aprovar:${contaId}-m1`)
    expect(
      (await repo.propor(agente, conversa, 'Outro texto', 2, `aprovar:${contaId}-m1`))
        .textoProposto,
    ).toBe('Oi!')
    const b = await repo.propor(agente, conversa, 'Resposta nova', 3, `aprovar:${contaId}-m2`)
    expect((await repo.obter(a.id))?.estado).toBe('expirada')
    expect(await repo.pendenteDaConversa(conversa)).toMatchObject({ id: b.id })
    // Decidida, a repetição com a mesma chave devolve a decidida (não volta à fila).
    await repo.decidir(b.id, { estado: 'recusada' }, null, 4)
    expect((await repo.propor(agente, conversa, 'x', 5, `aprovar:${contaId}-m2`)).estado).toBe(
      'recusada',
    )
  })

  it('o aviso é reservado uma vez por rodada e pode ser desfeito', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeAprovacao(d1, contaId)
    const conversa = await criarConversaDeTeste(d1, contaId)
    const p = await repo.propor(
      vendedorPrincipalDa(contaId),
      conversa,
      'Oi!',
      1_000,
      `aprovar:${contaId}-m1`,
    )
    const agora = 1_000 + 3 * 60_000
    expect((await pendentesParaAvisar(d1, agora, 10)).map((x) => x.id)).toContain(p.id)
    expect(await repo.reservarAviso(p.id, 0, agora)).toBe(true)
    expect(await repo.reservarAviso(p.id, 0, agora)).toBe(false)
    expect((await pendentesParaAvisar(d1, agora, 10)).map((x) => x.id)).not.toContain(p.id)
    const depois = agora + INTERVALO_DOS_AVISOS_MS
    expect((await pendentesParaAvisar(d1, depois, 10)).map((x) => x.id)).toContain(p.id)
    await repo.liberarAviso(p.id, 0, null)
    expect(await repo.obter(p.id)).toMatchObject({ avisos: 0, ultimoAvisoEm: null })
  })

  it('ligada pela chave da plataforma até 20 conversas aprovadas ou até o gestor liberar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agente = vendedorPrincipalDa(contaId)
    const repo = repositorioDeAprovacao(d1, contaId)
    await global(d1)
      .inserir(configuracoes, {
        chave: CHAVE_DA_APROVACAO_INICIAL,
        valor: 'ligado',
        atualizadoEm: 1,
      })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor: 'ligado' } })
    expect(await repo.situacao(agente)).toEqual({ ligada: true, aprovadas: 0, liberadaEm: null })
    for (let i = 0; i < CONVERSAS_DA_APROVACAO_INICIAL; i += 1) {
      const conversa = await criarConversaDeTeste(d1, contaId)
      const p = await repo.propor(agente, conversa, 'Oi!', 1, `aprovar:${contaId}-m${i}`)
      await repo.decidir(p.id, { estado: 'aprovada' }, gestorPrincipalDa(contaId), 2)
    }
    expect(await repo.situacao(agente)).toMatchObject({ ligada: false, aprovadas: 20 })

    const outra = await criarContaDeTeste(d1)
    const repoDaOutra = repositorioDeAprovacao(d1, outra)
    expect(await repoDaOutra.liberar(vendedorPrincipalDa(outra), 7)).toBe(true)
    expect(await repoDaOutra.liberar(vendedorPrincipalDa(outra), 9)).toBe(true)
    expect(await repoDaOutra.situacao(vendedorPrincipalDa(outra))).toEqual({
      ligada: false,
      aprovadas: 0,
      liberadaEm: 7,
    })
  })
})
