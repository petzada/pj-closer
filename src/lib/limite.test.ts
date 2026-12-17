import { describe, expect, it } from 'vitest'
import { limitador } from './limite'

describe('limitador', () => {
  it('deixa passar até o teto na janela e volta a deixar depois dela', () => {
    const limite = limitador(2, 1_000)
    expect(limite.permitir('a', 0)).toBe(true)
    expect(limite.permitir('a', 10)).toBe(true)
    expect(limite.permitir('a', 20)).toBe(false)
    expect(limite.permitir('b', 20)).toBe(true)
    expect(limite.permitir('a', 1_000)).toBe(true)
  })

  it('não guarda chaves sem limite', () => {
    const limite = limitador(1, 1_000, 2)
    limite.permitir('a', 0)
    limite.permitir('b', 0)
    limite.permitir('c', 0)
    // `a` foi esquecida: conta de novo do zero.
    expect(limite.permitir('a', 1)).toBe(true)
  })
})
