import type { D1Database } from '@cloudflare/workers-types'
import { describe, expect, it, vi } from 'vitest'
import { modeloSimulado } from '../../../agente/testes/modelo-simulado'
import { daConta } from '../../dono'
import { usoPorMes } from '../../esquema'
import { bancoDeTeste, criarContaDeTeste, testarIsolamento } from '../../testes/isolamento'
import { modeloMedido, registrarUso, repositorioDeUso } from './uso'

/** 25/11/2026 12:00 de Brasília (quarta, fora do pico da DeepSeek). */
const QUARTA = Date.UTC(2026, 10, 25, 15, 0, 0)
/** 30/11/2026 23:30 de Brasília: ainda novembro em Brasília, já dezembro em UTC. */
const FIM_DE_NOVEMBRO = Date.UTC(2026, 11, 1, 2, 30, 0)

describe('uso por mês', () => {
  it('soma por mês de Brasília e item, criando a linha na primeira vez', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso')
    const uso = repositorioDeUso(d1, conta)
    await uso.somar({ item: 'maps_text_search', chamadas: 1, quantidade: 3 }, QUARTA)
    await uso.somar({ item: 'maps_text_search', chamadas: 1, quantidade: 2 }, FIM_DE_NOVEMBRO)
    await uso.somar(
      { item: 'ia_haiku', chamadas: 1, tokensEntrada: 1_000, tokensEmCache: 400, tokensSaida: 50 },
      QUARTA,
    )
    // Nada a somar: não cria linha.
    await uso.somar({ item: 'transcricao', quantidade: 0 }, QUARTA)

    expect(await uso.doMes('2026-11')).toEqual([
      {
        item: 'ia_haiku',
        chamadas: 1,
        tokensEntrada: 1_000,
        tokensEmCache: 400,
        tokensSaida: 50,
        quantidade: 0,
      },
      {
        item: 'maps_text_search',
        chamadas: 2,
        tokensEntrada: 0,
        tokensEmCache: 0,
        tokensSaida: 0,
        quantidade: 5,
      },
    ])
    expect(await uso.doMes('2026-12')).toEqual([])
  })

  it('o modelo medido grava os tokens de cada chamada e devolve a resposta intacta', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso-ia')
    const modelo = modeloMedido(modeloSimulado(['oi', 'tudo bem']), d1, conta, () => QUARTA)
    expect(modelo.id).toBe('haiku')
    const resposta = await modelo.gerar({ sistema: 's', mensagens: [], maxTokens: 10 })
    await modelo.gerar({ sistema: 's', mensagens: [], maxTokens: 10 })
    expect(resposta.texto).toBe('oi')
    expect(await repositorioDeUso(d1, conta).doMes('2026-11')).toEqual([
      expect.objectContaining({
        item: 'ia_haiku',
        chamadas: 2,
        tokensEntrada: 200,
        tokensSaida: 40,
      }),
    ])
  })

  it('a DeepSeek no pico vira outro item', async () => {
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso-pico')
    // Quarta 25/11/2026, 07:00 UTC: pico da DeepSeek.
    const pico = Date.UTC(2026, 10, 25, 7, 0, 0)
    const modelo = modeloMedido(modeloSimulado(['a'], 'deepseek-flash'), d1, conta, () => pico)
    await modelo.gerar({ sistema: 's', mensagens: [], maxTokens: 10 })
    expect((await repositorioDeUso(d1, conta).doMes('2026-11')).map((u) => u.item)).toEqual([
      'ia_deepseek_flash_pico',
    ])
  })

  it('falha ao gravar não derruba quem chamou', async () => {
    const quebrado = {
      prepare: () => {
        throw new Error('banco fora')
      },
      batch: () => Promise.reject(new Error('banco fora')),
    } as unknown as D1Database
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const d1 = bancoDeTeste()
    const conta = await criarContaDeTeste(d1, 'uso-falha')
    await expect(
      registrarUso(quebrado, conta, { item: 'maps_text_search', quantidade: 1 }, QUARTA),
    ).resolves.toBeUndefined()
    const modelo = modeloMedido(modeloSimulado(['segue']), quebrado, conta, () => QUARTA)
    await expect(
      modelo.gerar({ sistema: 's', mensagens: [], maxTokens: 10 }),
    ).resolves.toMatchObject({ texto: 'segue' })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

testarIsolamento('uso por mês', {
  async semear(d1, contaA) {
    await repositorioDeUso(d1, contaA).somar({ item: 'maps_text_search', quantidade: 3 }, QUARTA)
    return null
  },
  tentativas: {
    'ler o uso de A': (d1, contaB) => repositorioDeUso(d1, contaB).doMes('2026-11'),
    'somar no mesmo mês e item': async (d1, contaB) => {
      await repositorioDeUso(d1, contaB).somar({ item: 'maps_text_search', quantidade: 9 }, QUARTA)
      return null
    },
    'ler a tabela pelo escopo de B': async (d1, contaB) =>
      daConta(d1, contaB).selecionar(usoPorMes),
  },
})
