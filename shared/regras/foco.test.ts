import { describe, expect, it } from 'vitest'
import { ajustarFoco, campanhaDaVez, type CampanhaParaFoco } from './foco'

const c = (id: string, extra: Partial<CampanhaParaFoco> = {}): CampanhaParaFoco => ({
  id,
  vendedorId: 'principal',
  estado: 'ativa',
  emFoco: false,
  prioridade: 0,
  criadoEm: 0,
  temFila: true,
  ...extra,
})

describe('ajustarFoco', () => {
  it('a primeira campanha da conta entra em foco; a segunda também; a terceira espera', () => {
    expect(ajustarFoco([c('a')])).toEqual({ sair: [], entrar: ['a'] })
    expect(ajustarFoco([c('a', { emFoco: true }), c('b', { prioridade: 1 })])).toEqual({
      sair: [],
      entrar: ['b'],
    })
    expect(
      ajustarFoco([
        c('a', { emFoco: true }),
        c('b', { emFoco: true, prioridade: 1 }),
        c('c', { prioridade: 2 }),
      ]),
    ).toEqual({ sair: [], entrar: [] })
  })

  it('a campanha que esvaziou, pausou ou foi arquivada sai e a primeira da fila entra', () => {
    const fila = [c('d', { prioridade: 4 }), c('c', { prioridade: 3 })]
    expect(
      ajustarFoco([c('a', { emFoco: true, temFila: false }), c('b', { emFoco: true }), ...fila]),
    ).toEqual({ sair: ['a'], entrar: ['c'] })
    expect(
      ajustarFoco([
        c('a', { emFoco: true, estado: 'pausada' }),
        c('b', { emFoco: true, estado: 'arquivada' }),
        ...fila,
      ]),
    ).toEqual({ sair: ['a', 'b'], entrar: ['c', 'd'] })
  })

  it('cada vendedor tem as próprias 2 vagas', () => {
    const outro = { vendedorId: 'adicional' }
    expect(
      ajustarFoco([
        c('a', { emFoco: true }),
        c('b', { emFoco: true, prioridade: 1 }),
        c('c', { prioridade: 2 }),
        c('x', { ...outro, prioridade: 5 }),
        c('y', { ...outro, prioridade: 6 }),
        c('z', { ...outro, prioridade: 7 }),
      ]),
    ).toEqual({ sair: [], entrar: ['x', 'y'] })
  })

  it('pausada ou sem fila não entra em foco', () => {
    expect(ajustarFoco([c('a', { estado: 'pausada' }), c('b', { temFila: false })])).toEqual({
      sair: [],
      entrar: [],
    })
  })
})

describe('campanhaDaVez', () => {
  it('alterna A, B, A, B entre as duas em foco', () => {
    const ordem: string[] = []
    let ultima: string | null = null
    for (let i = 0; i < 4; i++) {
      ultima = campanhaDaVez(['a', 'b'], ultima)
      ordem.push(ultima!)
    }
    expect(ordem).toEqual(['a', 'b', 'a', 'b'])
  })

  it('só uma com fila fica com tudo; nenhuma devolve null', () => {
    expect(campanhaDaVez(['b'], 'b')).toBe('b')
    expect(campanhaDaVez([], 'a')).toBeNull()
  })
})
