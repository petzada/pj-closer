import { describe, expect, it } from 'vitest'
import { gestorPrincipalDa } from '../../../contratos/usuarios-da-conta'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
} from '../../testes/isolamento'
import { repositorioDaRoleta } from './roleta'

const FILTROS = { ativa: true, regioes: ['SP'], segmentos: [] }

describe('roleta', () => {
  it('quem nunca recebeu vem primeiro; quem recebe vai para o fim', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const outraConta = await criarContaDeTeste(d1)
    const r1 = await criarResponsavelDeTeste(d1, contaId)
    const r2 = await criarResponsavelDeTeste(d1, contaId)
    const repo = repositorioDaRoleta(d1, contaId)
    await repo.definir(r1, FILTROS, 1)
    await repo.definir(r2, FILTROS, 1)
    await repo.registrarDesfecho(r1, 5)
    expect((await repo.listar()).map((r) => r.responsavelId)).toEqual([r2, r1])
    await repo.registrarDesfecho(r2, 6)
    expect((await repo.listar()).map((r) => r.responsavelId)).toEqual([r1, r2])

    await repo.definir(r1, { ativa: false, regioes: [], segmentos: ['6920601'] }, 7)
    expect((await repo.listar()).find((r) => r.responsavelId === r1)).toMatchObject({
      ativa: false,
      segmentos: ['6920601'],
    })
    const deFora = await criarResponsavelDeTeste(d1, outraConta)
    await expect(repo.definir(deFora, FILTROS, 8)).rejects.toThrow('fora da conta')
  })
})

testarIsolamento('roleta', {
  async semear(d1, contaA) {
    const gestor = gestorPrincipalDa(contaA)
    await repositorioDaRoleta(d1, contaA).definir(gestor, FILTROS, 1)
    return { gestor }
  },
  tentativas: {
    'listar a roleta de A': async (d1, contaB) => repositorioDaRoleta(d1, contaB).listar(),
    'trocar os filtros do gestor de A': async (d1, contaB, { gestor }) =>
      repositorioDaRoleta(d1, contaB).definir(
        gestor,
        { ativa: false, regioes: [], segmentos: [] },
        2,
      ),
    'mexer no rodízio de A': async (d1, contaB, { gestor }) =>
      repositorioDaRoleta(d1, contaB).registrarDesfecho(gestor, 2),
  },
})
