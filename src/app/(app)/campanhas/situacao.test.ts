import { describe, expect, it } from 'vitest'
import {
  entraramEmFocoSozinhas,
  estadoDaEmpresa,
  mover,
  reordenarDentro,
  situacaoDaCampanha,
} from './situacao'

const andamento = (naFila: number) => ({ naFila, abordados: 0, responderam: 0 })

describe('situação da campanha', () => {
  const c = (estado: 'ativa' | 'pausada' | 'concluida', naFila: number, emFoco = false) => ({
    estado,
    andamento: andamento(naFila),
    emFoco,
  })

  it('ativa com fila está em foco ou na fila; sem itens, terminou', () => {
    expect(situacaoDaCampanha(c('ativa', 3, true))).toBe('em_foco')
    expect(situacaoDaCampanha(c('ativa', 3))).toBe('na_fila')
    expect(situacaoDaCampanha(c('ativa', 0, true))).toBe('terminou')
    expect(situacaoDaCampanha(c('concluida', 0))).toBe('terminou')
  })

  it('pausada continua pausada mesmo com fila', () => {
    expect(situacaoDaCampanha(c('pausada', 5))).toBe('pausada')
    expect(situacaoDaCampanha(c('pausada', 0))).toBe('pausada')
  })

  it('avisa por 3 dias a campanha que entrou em foco sozinha', () => {
    const agora = 10 * 24 * 60 * 60 * 1000
    const lista = [
      { id: 'a', emFoco: true, focoAutomaticoEm: agora - 1000 },
      { id: 'b', emFoco: true, focoAutomaticoEm: agora - 4 * 24 * 60 * 60 * 1000 },
      { id: 'c', emFoco: true, focoAutomaticoEm: null },
      { id: 'd', emFoco: false, focoAutomaticoEm: agora },
    ]
    expect(entraramEmFocoSozinhas(lista, agora).map((x) => x.id)).toEqual(['a'])
  })
})

describe('ordem pelas setas', () => {
  const lista = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

  it('sobe e desce uma posição', () => {
    expect(mover(lista, 'b', -1).map((x) => x.id)).toEqual(['b', 'a', 'c'])
    expect(mover(lista, 'b', 1).map((x) => x.id)).toEqual(['a', 'c', 'b'])
    expect(lista.map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('nas pontas ou com id desconhecido devolve a mesma lista', () => {
    expect(mover(lista, 'a', -1)).toBe(lista)
    expect(mover(lista, 'c', 1)).toBe(lista)
    expect(mover(lista, 'x', 1)).toBe(lista)
  })
})

describe('estado da empresa na campanha', () => {
  it('fala em palavras simples e explica por que saiu da fila', () => {
    expect(estadoDaEmpresa({ estado: 'pendente', motivoDoCancelamento: null })).toBe('Na fila')
    expect(estadoDaEmpresa({ estado: 'enviado', motivoDoCancelamento: null })).toBe('Abordada')
    expect(estadoDaEmpresa({ estado: 'cancelado', motivoDoCancelamento: 'bloqueado' })).toBe(
      'Fora da fila: pediu para não receber mensagens',
    )
    expect(estadoDaEmpresa({ estado: 'cancelado', motivoDoCancelamento: 'novo_motivo' })).toBe(
      'Fora da fila',
    )
  })
})

it('mudar a ordem numa aba mantém o lugar das campanhas da outra', () => {
  const fila = ['busca-1', 'planilha-1', 'busca-2', 'planilha-2'].map((id) => ({ id }))
  const nova = reordenarDentro(fila, [{ id: 'planilha-2' }, { id: 'planilha-1' }])
  expect(nova.map((c) => c.id)).toEqual(['busca-1', 'planilha-2', 'busca-2', 'planilha-1'])
})
