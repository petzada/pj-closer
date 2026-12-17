import { describe, expect, it } from 'vitest'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDeAceites } from './aceites'

describe('repositorioDeAceites', () => {
  it('registra o aceite com tipo, versão e data, e consulta depois', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAceites(d1, await criarContaDeTeste(d1))

    expect(await repo.obter('risco_de_banimento', 'v1')).toBeNull()
    const aceite = await repo.registrar('risco_de_banimento', 'v1', 1_000)
    expect(aceite).toMatchObject({ tipo: 'risco_de_banimento', versao: 'v1', aceitoEm: 1_000 })
    expect(await repo.obter('risco_de_banimento', 'v1')).toEqual(aceite)
    expect(await repo.obter('risco_de_banimento', 'v2')).toBeNull()
    expect(await repo.obter('termos', 'v1')).toBeNull()
  })

  it('aceitar de novo o mesmo texto mantém o primeiro aceite; versão nova cria outro', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAceites(d1, await criarContaDeTeste(d1))

    const primeiro = await repo.registrar('risco_de_banimento', 'v1', 1_000)
    const repetido = await repo.registrar('risco_de_banimento', 'v1', 9_000)
    expect(repetido).toEqual(primeiro)

    await repo.registrar('risco_de_banimento', 'v2', 5_000)
    expect((await repo.listar()).map((a) => a.versao)).toEqual(['v2', 'v1'])
  })

  it('aponta o que falta aceitar; versão nova dos termos exige novo aceite', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAceites(d1, await criarContaDeTeste(d1))
    const v1 = [
      { tipo: 'termos', versao: 'v1' },
      { tipo: 'privacidade', versao: 'v1' },
    ] as const

    expect(await repo.pendentes(v1)).toEqual(v1)
    await repo.registrar('termos', 'v1', 1_000)
    expect(await repo.pendentes(v1)).toEqual([{ tipo: 'privacidade', versao: 'v1' }])
    await repo.registrar('privacidade', 'v1', 1_000)
    expect(await repo.pendentes(v1)).toEqual([])

    // Termos mudaram de versão: o aceite antigo não vale para a nova, só a política continua aceita.
    const v2 = [
      { tipo: 'termos', versao: 'v2' },
      { tipo: 'privacidade', versao: 'v1' },
    ] as const
    expect(await repo.pendentes(v2)).toEqual([{ tipo: 'termos', versao: 'v2' }])
    expect(await repo.pendentes([{ ...v2[0], versoesAnterioresValidas: ['v1'] }, v2[1]])).toEqual(
      [],
    )
    expect(await repo.obter('termos', 'v2')).toBeNull()
    await repo.registrar('termos', 'v2', 2_000)
    expect(await repo.pendentes(v2)).toEqual([])
    // O aceite da versão antiga continua registrado, com a data dele.
    expect(await repo.obter('termos', 'v1')).toMatchObject({ aceitoEm: 1_000 })
    expect(await repo.pendentes([])).toEqual([])
  })

  it('aceite de um tipo não conta para outro tipo com a mesma versão', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAceites(d1, await criarContaDeTeste(d1))
    await repo.registrar('termos', 'v1', 1_000)
    expect(await repo.pendentes([{ tipo: 'responsabilidade_pela_oferta', versao: 'v1' }])).toEqual([
      { tipo: 'responsabilidade_pela_oferta', versao: 'v1' },
    ])
  })

  it('recusa aceite sem versão', async () => {
    const d1 = bancoDeTeste()
    const repo = repositorioDeAceites(d1, await criarContaDeTeste(d1))
    await expect(repo.registrar('risco_de_banimento', ' ', 1)).rejects.toThrow()
  })
})

testarIsolamento('aceites', {
  async semear(d1, contaA) {
    const repo = repositorioDeAceites(d1, contaA)
    await repo.registrar('risco_de_banimento', 'v1', 1_000)
    await repo.registrar('termos', 'v1', 1_000)
    await repo.registrar('privacidade', 'v1', 1_000)
    await repo.registrar('responsabilidade_pela_oferta', 'v1', 1_000)
    return {}
  },
  tentativas: {
    'ler o aceite de A': (d1, contaB) =>
      repositorioDeAceites(d1, contaB).obter('risco_de_banimento', 'v1'),
    'ler o aceite dos termos de A': (d1, contaB) =>
      repositorioDeAceites(d1, contaB).obter('termos', 'v1'),
    'listar os aceites de A': (d1, contaB) => repositorioDeAceites(d1, contaB).listar(),
  },
})

describe('aceites entre contas', () => {
  it('o aceite dos termos da conta A não libera a conta B', async () => {
    const d1 = bancoDeTeste()
    const contaA = await criarContaDeTeste(d1, 'a')
    const contaB = await criarContaDeTeste(d1, 'b')
    const exigidos = [
      { tipo: 'termos', versao: 'v1' },
      { tipo: 'privacidade', versao: 'v1' },
    ] as const
    await repositorioDeAceites(d1, contaA).registrar('termos', 'v1', 1_000)
    await repositorioDeAceites(d1, contaA).registrar('privacidade', 'v1', 1_000)

    expect(await repositorioDeAceites(d1, contaA).pendentes(exigidos)).toEqual([])
    expect(await repositorioDeAceites(d1, contaB).pendentes(exigidos)).toEqual(exigidos)
  })
})
