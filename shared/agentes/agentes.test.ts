// Agentes a partir dos vendedores (E4.1, RF15): criação dentro das vagas do plano, regra de
// trabalho com a vaga do plano e a regra herdada intacta para o adicional do Garimpo.
import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../contratos/tempo'
import { idVendedor, vendedorPrincipalDa } from '../contratos/vendedor'
import { repositorioDeVendedores } from '../db/repos/vendedores/vendedores'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../db/testes/isolamento'
import { criarAdicional } from '../vendedores/testes/apoio'
import { nomeDoAgente, repositorioDeAgentes } from './agentes'
import { situacaoDoAgente, vagasProvisorias, type VagasDaConta } from './vigencia'

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0)
const vagas =
  (quantas: number): VagasDaConta =>
  async () =>
    quantas

async function criado(
  contaId: Parameters<typeof repositorioDeAgentes>[1],
  nome: string,
  em: number,
) {
  const resultado = await repositorioDeAgentes(bancoDeTeste(), contaId).criar({
    nome,
    vagas: 5,
    agora: em,
  })
  if (resultado.resultado !== 'criado') throw new Error('o agente devia caber')
  return resultado.agente
}

describe('criar agente', () => {
  it('nasce em criação, com os dias e o horário do principal, e só se couber na vaga', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    await repositorioDeVendedores(d1, contaId).salvarJanela(
      vendedorPrincipalDa(contaId),
      { dias: [1, 3, 5], inicioMinutos: 600, fimMinutos: 960 },
      AGORA,
    )
    const repo = repositorioDeAgentes(d1, contaId)

    expect(await repo.criar({ nome: 'SST', vagas: 1, agora: AGORA })).toEqual({
      resultado: 'sem_vaga',
    })
    const resultado = await repo.criar({ nome: '  Corretora   Exemplo ', vagas: 2, agora: AGORA })
    expect(resultado).toMatchObject({ resultado: 'criado' })
    expect(resultado.resultado === 'criado' && resultado.agente).toMatchObject({
      papel: 'adicional',
      estado: 'criando',
      nome: 'Corretora Exemplo',
      janelaDias: [1, 3, 5],
      janelaInicioMinutos: 600,
      janelaFimMinutos: 960,
    })
    expect(await repo.criar({ nome: 'Terceiro', vagas: 2, agora: AGORA })).toEqual({
      resultado: 'sem_vaga',
    })
    expect((await repo.doPlano()).map((a) => a.papel)).toEqual(['principal', 'adicional'])
  })

  it('repetir com o mesmo id devolve "já existia" com o mesmo agente, sem criar outro', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDeAgentes(d1, contaId)
    const id = idVendedor(`agente-${crypto.randomUUID()}`)
    const primeiro = await repo.criar({ id, nome: 'SST', vagas: 2, agora: AGORA })
    const segundo = await repo.criar({ id, nome: 'Outro nome', vagas: 2, agora: AGORA + 1 })
    if (primeiro.resultado !== 'criado') throw new Error('o primeiro pedido devia criar')
    expect(segundo).toEqual({ resultado: 'ja_existia', agente: primeiro.agente })
    expect(await repo.doPlano()).toHaveLength(2)
  })

  it('o adicional comprado no Garimpo não ocupa vaga do plano', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    await criarAdicional(d1, contaId)
    const repo = repositorioDeAgentes(d1, contaId)
    expect(await repo.doPlano()).toHaveLength(1)
    expect((await repo.criar({ nome: 'SST', vagas: 2, agora: AGORA })).resultado).toBe('criado')
  })

  it('nome vazio vira o padrão e nome comprido é cortado', () => {
    expect(nomeDoAgente('   ')).toBe('Meu vendedor')
    expect(nomeDoAgente('x'.repeat(80))).toHaveLength(60)
  })
})

describe('situação do agente (vaga do plano)', () => {
  it('trabalha dentro das vagas; em criação só conecta; além das vagas para', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const antigo = await criado(contaId, 'Antigo', AGORA)
    const novo = await criado(contaId, 'Novo', AGORA + 1)

    expect(await situacaoDoAgente(d1, contaId, antigo.id, AGORA, vagas(3))).toMatchObject({
      pode: false,
      motivo: 'criando',
    })
    expect(
      (await situacaoDoAgente(d1, contaId, antigo.id, AGORA, vagas(3), { paraConectar: true }))
        .pode,
    ).toBe(true)

    const vendedores = repositorioDeVendedores(d1, contaId)
    await vendedores.ativar(antigo.id, AGORA)
    await vendedores.ativar(novo.id, AGORA)
    expect((await situacaoDoAgente(d1, contaId, novo.id, AGORA, vagas(3))).pode).toBe(true)

    // Desceu para 2 vagas: o mais novo para, o mais antigo e o principal seguem.
    expect(await situacaoDoAgente(d1, contaId, novo.id, AGORA, vagas(2))).toMatchObject({
      pode: false,
      motivo: 'fora_das_vagas',
    })
    expect((await situacaoDoAgente(d1, contaId, antigo.id, AGORA, vagas(2))).pode).toBe(true)
    expect(
      (await situacaoDoAgente(d1, contaId, vendedorPrincipalDa(contaId), AGORA, vagas(0))).pode,
    ).toBe(true)
  })

  it('o dublê até o E9.1 só deixa o principal trabalhar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const agente = await criado(contaId, 'SST', AGORA)
    await repositorioDeVendedores(d1, contaId).ativar(agente.id, AGORA)
    expect(await situacaoDoAgente(d1, contaId, agente.id, AGORA, vagasProvisorias)).toMatchObject({
      pode: false,
      motivo: 'fora_das_vagas',
    })
  })

  it('o adicional do Garimpo segue a regra herdada da vaga dele', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const vendedorId = await criarAdicional(d1, contaId, {
      vaga: { estado: 'ativo', periodoAte: AGORA - 1, canceladoEm: AGORA - DIA_MS },
    })
    expect((await situacaoDoAgente(d1, contaId, vendedorId, AGORA - 2, vagas(0))).pode).toBe(true)
    expect(await situacaoDoAgente(d1, contaId, vendedorId, AGORA, vagas(9))).toMatchObject({
      pode: false,
      motivo: 'adicional_fora_de_vigor',
    })
  })

  it('agente de outra conta é inexistente', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const agente = await criado(contaA, 'SST', AGORA)
    expect(await situacaoDoAgente(d1, contaB, agente.id, AGORA, vagas(5))).toMatchObject({
      pode: false,
      vendedor: null,
      motivo: 'inexistente',
    })
  })
})

testarIsolamento('agentes', {
  async semear(d1, contaA) {
    const resultado = await repositorioDeAgentes(d1, contaA).criar({
      nome: 'Agente de A',
      vagas: 5,
      agora: AGORA,
    })
    if (resultado.resultado !== 'criado') throw new Error('o agente de A devia caber')
    return { agenteId: resultado.agente.id }
  },
  tentativas: {
    'listar os agentes de A': async (d1, contaB) =>
      (await repositorioDeAgentes(d1, contaB).doPlano()).filter((a) => a.papel !== 'principal'),
    'recriar o agente de A pelo id': (d1, contaB, { agenteId }) =>
      repositorioDeAgentes(d1, contaB).criar({ id: agenteId, nome: 'B', vagas: 5, agora: AGORA }),
    'ver a situação do agente de A': async (d1, contaB, { agenteId }) =>
      (await situacaoDoAgente(d1, contaB, agenteId, AGORA, vagas(5))).vendedor,
  },
})
