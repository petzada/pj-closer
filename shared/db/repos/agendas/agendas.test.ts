import { describe, expect, it } from 'vitest'
import { gestorPrincipalDa, type IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
  testarIsolamentoEntreResponsaveis,
} from '../../testes/isolamento'
import { repositorioDeAgendas } from './agendas'

const agendaDe = (responsavelId: IdUsuarioDaConta) => ({
  responsavelId,
  provedor: 'google' as const,
  email: 'agenda@exemplo.invalid',
  calendarioId: 'primary',
  tokenCifrado: 'cifrado-de-teste',
  escopos: null,
})

describe('agendas conectadas', () => {
  it('reconectar troca a agenda viva; o responsável só conecta a dele', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const responsavel = await criarResponsavelDeTeste(d1, contaId)
    const outro = await criarResponsavelDeTeste(d1, contaId)
    const dele = repositorioDeAgendas(d1, contaId, { responsavelId: responsavel })

    const primeira = await dele.conectar(agendaDe(responsavel), 1)
    const segunda = await dele.conectar(agendaDe(responsavel), 2)
    expect((await dele.listar()).map((a) => a.id)).toEqual([segunda.id])
    expect(primeira.id).not.toBe(segunda.id)
    expect((await dele.doResponsavel(responsavel))?.id).toBe(segunda.id)

    await expect(dele.conectar(agendaDe(outro), 3)).rejects.toThrow()
    expect(await dele.remover(segunda.id, 4)).toBe(true)
    expect(await dele.listar()).toEqual([])
  })
})

testarIsolamento('agendas conectadas', {
  async semear(d1, contaA) {
    const gestor = gestorPrincipalDa(contaA)
    const agenda = await repositorioDeAgendas(d1, contaA, { gestor: true }).conectar(
      agendaDe(gestor),
      1,
    )
    return { id: agenda.id, gestor }
  },
  tentativas: {
    'listar as agendas de A': async (d1, contaB) =>
      repositorioDeAgendas(d1, contaB, { gestor: true }).listar(),
    'ler a agenda do gestor de A': async (d1, contaB, { gestor }) =>
      repositorioDeAgendas(d1, contaB, { gestor: true }).doResponsavel(gestor),
    'conectar uma agenda no gestor de A': async (d1, contaB, { gestor }) =>
      repositorioDeAgendas(d1, contaB, { gestor: true }).conectar(agendaDe(gestor), 2),
    'remover a agenda de A': async (d1, contaB, { id }) =>
      repositorioDeAgendas(d1, contaB, { gestor: true }).remover(id, 2),
  },
})

testarIsolamentoEntreResponsaveis('agendas conectadas', {
  async semear(d1, contaId, responsavelA) {
    const agenda = await repositorioDeAgendas(d1, contaId, {
      responsavelId: responsavelA,
    }).conectar(agendaDe(responsavelA), 1)
    return { id: agenda.id, responsavelA }
  },
  tentativas: {
    'listar a agenda de A': async (d1, contaId, responsavelB) =>
      repositorioDeAgendas(d1, contaId, { responsavelId: responsavelB }).listar(),
    'ler a agenda de A': async (d1, contaId, responsavelB, { responsavelA }) =>
      repositorioDeAgendas(d1, contaId, { responsavelId: responsavelB }).doResponsavel(
        responsavelA,
      ),
    'trocar a agenda de A': async (d1, contaId, responsavelB, { responsavelA }) =>
      repositorioDeAgendas(d1, contaId, { responsavelId: responsavelB }).conectar(
        agendaDe(responsavelA),
        2,
      ),
    'remover a agenda de A': async (d1, contaId, responsavelB, { id }) =>
      repositorioDeAgendas(d1, contaId, { responsavelId: responsavelB }).remover(id, 2),
  },
})
