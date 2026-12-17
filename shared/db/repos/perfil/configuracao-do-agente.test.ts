import { describe, expect, it } from 'vitest'
import { vendedorPrincipalDa } from '../../../contratos/vendedor'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { repositorioDaConfiguracaoDoAgente } from './configuracao-do-agente'

const PERGUNTAS = [
  { pergunta: 'Quem cuida da folha hoje?', corte: null },
  { pergunta: 'Quantos funcionários?', corte: 'Corta abaixo de 10' },
  { pergunta: 'Você decide a troca de contador?', corte: 'Corta se não decide' },
]

describe('configuração do agente', () => {
  it('grava as perguntas e os temas do vendedor, criando o perfil se faltar', async () => {
    const d1 = bancoDeTeste()
    const contaId = await criarContaDeTeste(d1)
    const repo = repositorioDaConfiguracaoDoAgente(d1, contaId, vendedorPrincipalDa(contaId))
    expect(await repo.obter()).toEqual({ perguntasDeQualificacao: [], temasProibidos: [] })
    expect(await repo.salvarPerguntas(PERGUNTAS, 1)).toBe(true)
    expect(await repo.salvarTemas(['Preço', 'Desconto'], 2)).toBe(true)
    expect(await repo.obter()).toEqual({
      perguntasDeQualificacao: PERGUNTAS,
      temasProibidos: ['Preço', 'Desconto'],
    })
  })
})

testarIsolamento('configuração do agente', {
  async semear(d1, contaA) {
    const agente = vendedorPrincipalDa(contaA)
    await repositorioDaConfiguracaoDoAgente(d1, contaA, agente).salvarTemas(['Preço'], 1)
    return { agente }
  },
  tentativas: {
    'ler os temas de A': async (d1, contaB, { agente }) =>
      (await repositorioDaConfiguracaoDoAgente(d1, contaB, agente).obter()).temasProibidos,
    'trocar os temas de A': async (d1, contaB, { agente }) =>
      repositorioDaConfiguracaoDoAgente(d1, contaB, agente).salvarTemas(['Outro'], 2),
    'trocar as perguntas de A': async (d1, contaB, { agente }) =>
      repositorioDaConfiguracaoDoAgente(d1, contaB, agente).salvarPerguntas(PERGUNTAS, 2),
  },
})
