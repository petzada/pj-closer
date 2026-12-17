import { describe, expect, it } from 'vitest'
import type { IdConta } from '../../../contratos/conta'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { gestorPrincipalDa, type IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import {
  bancoDeTeste,
  criarContaDeTeste,
  criarResponsavelDeTeste,
  testarIsolamento,
  testarIsolamentoEntreResponsaveis,
} from '../../testes/isolamento'
import type { D1Database } from '@cloudflare/workers-types'
import { criarConversaDeTeste } from '../../testes/conversa-de-teste'
import { ResultadoInvalido, repositorioDeDesfechos } from './desfechos'

async function marcarReuniao(d1: D1Database, contaId: IdConta, responsavelId: IdUsuarioDaConta) {
  return repositorioDeDesfechos(d1, contaId, { gestor: true }).criar(
    { vendedorId: vendedorPrincipalDa(contaId), responsavelId, inicioEm: 10_000, local: 'meet' },
    1,
  )
}

describe('desfechos', () => {
  it('reunião ruim e perdeu exigem motivo; o resultado encerra o desfecho', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const responsavel = await criarResponsavelDeTeste(d1, contaId)
    const desfecho = await marcarReuniao(d1, contaId, responsavel)
    const dele = repositorioDeDesfechos(d1, contaId, { responsavelId: responsavel })

    await expect(
      dele.marcarResultado(desfecho.id, { resultado: 'reuniao_ruim' }, responsavel, 2),
    ).rejects.toThrow(ResultadoInvalido)
    await expect(
      dele.marcarResultado(
        desfecho.id,
        { resultado: 'perdeu', motivoDaPerda: ' ' },
        responsavel,
        2,
      ),
    ).rejects.toThrow(ResultadoInvalido)

    expect(
      await dele.marcarResultado(
        desfecho.id,
        { resultado: 'reuniao_ruim', motivoDaReuniaoRuim: 'fora_do_perfil', motivoDaPerda: 'x' },
        responsavel,
        3,
      ),
    ).toBe(true)
    expect(await dele.obter(desfecho.id)).toMatchObject({
      estado: 'encerrado',
      resultado: 'reuniao_ruim',
      motivoDaReuniaoRuim: 'fora_do_perfil',
      motivoDaPerda: null,
      resultadoPor: responsavel,
    })
  })

  it('o gestor vê tudo; o responsável não cria; responsável de outra conta não entra', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const outraConta = await criarContaDeTeste(d1)
    const r1 = await criarResponsavelDeTeste(d1, contaId)
    const r2 = await criarResponsavelDeTeste(d1, contaId)
    const deFora = await criarResponsavelDeTeste(d1, outraConta)
    await marcarReuniao(d1, contaId, r1)
    await marcarReuniao(d1, contaId, r2)
    expect(await repositorioDeDesfechos(d1, contaId, { gestor: true }).listar()).toHaveLength(2)
    await expect(
      repositorioDeDesfechos(d1, contaId, { responsavelId: r1 }).criar(
        { vendedorId: vendedorPrincipalDa(contaId), responsavelId: r1 },
        1,
      ),
    ).rejects.toThrow()
    await expect(marcarReuniao(d1, contaId, deFora)).rejects.toThrow('fora da conta')
  })
})

describe('repetição do evento (pelo menos uma vez)', () => {
  it('a conversa tem um desfecho aberto só, e o evento da agenda entra uma vez', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const conversaId = await criarConversaDeTeste(d1, contaId)
    const repo = repositorioDeDesfechos(d1, contaId, { gestor: true })
    const agente = vendedorPrincipalDa(contaId)
    const gestor = gestorPrincipalDa(contaId)

    const primeiro = await repo.criar({ vendedorId: agente, conversaId, inicioEm: 10 }, 1)
    expect((await repo.criar({ vendedorId: agente, conversaId, inicioEm: 10 }, 2)).id).toBe(
      primeiro.id,
    )
    const doEvento = await repo.criar({ vendedorId: agente, eventoExternoId: 'evento-1' }, 3)
    expect((await repo.criar({ vendedorId: agente, eventoExternoId: 'evento-1' }, 4)).id).toBe(
      doEvento.id,
    )
    expect(await repo.listar()).toHaveLength(2)

    // Encerrado o primeiro, a conversa aceita um desfecho novo.
    await repo.marcarResultado(primeiro.id, { resultado: 'nao_apareceu' }, gestor, 5)
    const novo = await repo.criar(
      { vendedorId: agente, conversaId, remarcadoDe: primeiro.id, inicioEm: 20 },
      6,
    )
    expect(novo.id).not.toBe(primeiro.id)
  })
})

testarIsolamento('desfechos', {
  async semear(d1, contaA) {
    const desfecho = await marcarReuniao(d1, contaA, gestorPrincipalDa(contaA))
    return { id: desfecho.id, gestorDeA: gestorPrincipalDa(contaA) }
  },
  tentativas: {
    'listar os desfechos de A': async (d1, contaB) =>
      repositorioDeDesfechos(d1, contaB, { gestor: true }).listar(),
    'ler um desfecho de A': async (d1, contaB, { id }) =>
      repositorioDeDesfechos(d1, contaB, { gestor: true }).obter(id),
    'ler um desfecho de A como o responsável dele': async (d1, contaB, { id, gestorDeA }) =>
      repositorioDeDesfechos(d1, contaB, { responsavelId: gestorDeA }).obter(id),
    'marcar o resultado de um desfecho de A': async (d1, contaB, { id }) =>
      repositorioDeDesfechos(d1, contaB, { gestor: true }).marcarResultado(
        id,
        { resultado: 'fechou' },
        gestorPrincipalDa(contaB),
        2,
      ),
  },
})

testarIsolamentoEntreResponsaveis('desfechos', {
  async semear(d1, contaId, responsavelA) {
    const desfecho = await marcarReuniao(d1, contaId, responsavelA)
    return { id: desfecho.id }
  },
  tentativas: {
    'listar as reuniões de A': async (d1, contaId, responsavelB) =>
      repositorioDeDesfechos(d1, contaId, { responsavelId: responsavelB }).listar(),
    'ler a reunião de A': async (d1, contaId, responsavelB, { id }) =>
      repositorioDeDesfechos(d1, contaId, { responsavelId: responsavelB }).obter(id),
    'marcar o resultado da reunião de A': async (d1, contaId, responsavelB, { id }) =>
      repositorioDeDesfechos(d1, contaId, { responsavelId: responsavelB }).marcarResultado(
        id,
        { resultado: 'nao_apareceu' },
        responsavelB,
        2,
      ),
  },
})
