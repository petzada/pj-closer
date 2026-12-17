import { describe, expect, it } from 'vitest'
import { calcularPrioridade, faixaDePorte } from './prioridade'

const ordem = (avaliacoes: number[]) =>
  [...avaliacoes].sort(
    (a, b) => calcularPrioridade({ avaliacoes: b }) - calcularPrioridade({ avaliacoes: a }),
  )

describe('calcularPrioridade (ordem por porte)', () => {
  it('faixa do meio primeiro, das mais avaliadas para as menos', () => {
    expect(ordem([10, 250, 40])).toEqual([250, 40, 10])
  })

  it('depois as com menos de 5, das mais avaliadas para as menos', () => {
    expect(ordem([0, 3, 12])).toEqual([12, 3, 0])
  })

  it('por último as com mais de 300, das menos avaliadas para as mais', () => {
    expect(ordem([5000, 2, 301, 80])).toEqual([80, 2, 301, 5000])
  })

  it('os limites: 5 e 300 são da faixa do meio; 4 e 301 ficam fora', () => {
    expect([4, 5, 300, 301].map(faixaDePorte)).toEqual([
      'poucas_avaliacoes',
      'meio',
      'meio',
      'muitas_avaliacoes',
    ])
    expect(ordem([4, 301, 5, 300])).toEqual([300, 5, 4, 301])
  })

  it('avaliações absurdas, negativas ou quebradas ficam dentro do intervalo', () => {
    expect(calcularPrioridade({ avaliacoes: 10_000_000 })).toBe(0)
    expect(calcularPrioridade({ avaliacoes: -5 })).toBe(calcularPrioridade({ avaliacoes: 0 }))
    expect(calcularPrioridade({ avaliacoes: 4.7 })).toBe(calcularPrioridade({ avaliacoes: 4 }))
  })
})
