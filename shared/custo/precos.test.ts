import { describe, expect, it } from 'vitest'
import {
  CUSTO_DA_CONEXAO_CENTAVOS,
  custoDoMes,
  custoEmDolaresDoItem,
  ehMes,
  itemDaIA,
  lerCambio,
  limitesDoMes,
  mesAnterior,
  mesDeBrasilia,
  segundosDeAudio,
} from './precos'

const vazio = { chamadas: 0, tokensEntrada: 0, tokensEmCache: 0, tokensSaida: 0, quantidade: 0 }

describe('tabela de preços do custo por cliente', () => {
  it('converte cada item em dólares', () => {
    // Haiku: 1 milhão de entrada sem cache (US$ 0,10) + 1 milhão de saída (US$ 0,50).
    expect(
      custoEmDolaresDoItem({
        ...vazio,
        item: 'ia_haiku',
        tokensEntrada: 1_000_000,
        tokensSaida: 1_000_000,
      }),
    ).toBeCloseTo(0.6)
    // Cache lido custa US$ 0,01 por milhão no Haiku.
    expect(
      custoEmDolaresDoItem({
        ...vazio,
        item: 'ia_haiku',
        tokensEntrada: 1_000_000,
        tokensEmCache: 1_000_000,
      }),
    ).toBeCloseTo(0.01)
    // DeepSeek no pico custa o dobro.
    const deepseek = { ...vazio, tokensEntrada: 1_000_000 }
    expect(custoEmDolaresDoItem({ ...deepseek, item: 'ia_deepseek_flash_pico' })).toBeCloseTo(
      2 * custoEmDolaresDoItem({ ...deepseek, item: 'ia_deepseek_flash' }),
    )
    expect(
      custoEmDolaresDoItem({ ...vazio, item: 'maps_text_search', quantidade: 100 }),
    ).toBeCloseTo(3.5)
    expect(custoEmDolaresDoItem({ ...vazio, item: 'transcricao', quantidade: 120 })).toBeCloseTo(
      0.001,
    )
  })

  it('soma o mês em reais pelo câmbio, com a conexão como rubrica fixa por vendedor', () => {
    const custo = custoDoMes({
      usos: [{ ...vazio, item: 'maps_text_search', quantidade: 100 }],
      vendedoresComConexao: 2,
      cambio: 5,
    })
    expect(custo.porRubrica.maps_text_search).toBeCloseTo(1_750)
    expect(custo.porRubrica.conexao).toBe(2 * CUSTO_DA_CONEXAO_CENTAVOS)
    expect(custo.totalCentavos).toBeCloseTo(1_750 + 2 * CUSTO_DA_CONEXAO_CENTAVOS)
    expect(custoDoMes({ usos: [], vendedoresComConexao: 0, cambio: 5 })).toEqual({
      porRubrica: {},
      totalCentavos: 0,
    })
  })

  it('lê o câmbio do painel só dentro da faixa', () => {
    expect(lerCambio('5.40')).toBe(5.4)
    expect(lerCambio(' 5,75 ')).toBe(5.75)
    expect(lerCambio('540')).toBeNull()
    expect(lerCambio('abc')).toBeNull()
    expect(lerCambio(null)).toBeNull()
  })

  it('escolhe o item da IA pelo modelo e pelo pico da DeepSeek', () => {
    const quarta = Date.UTC(2026, 10, 25, 15, 0, 0)
    expect(itemDaIA('haiku', quarta)).toBe('ia_haiku')
    expect(itemDaIA('deepseek-flash', quarta)).toBe('ia_deepseek_flash')
    expect(itemDaIA('deepseek-flash', Date.UTC(2026, 10, 25, 7, 0, 0))).toBe(
      'ia_deepseek_flash_pico',
    )
  })

  it('mês de Brasília e seus limites', () => {
    expect(mesDeBrasilia(Date.UTC(2026, 11, 1, 2, 59, 59))).toBe('2026-11')
    expect(mesDeBrasilia(Date.UTC(2026, 11, 1, 3, 0, 0))).toBe('2026-12')
    expect(limitesDoMes('2026-11')).toEqual({
      inicio: Date.UTC(2026, 10, 1, 3, 0, 0),
      fim: Date.UTC(2026, 11, 1, 3, 0, 0),
    })
    expect(mesAnterior('2026-01')).toBe('2025-12')
    expect(ehMes('2026-11')).toBe(true)
    expect(ehMes('2026-13')).toBe(false)
    expect(segundosDeAudio(0)).toBe(1)
    expect(segundosDeAudio(20_001)).toBe(11)
  })
})
