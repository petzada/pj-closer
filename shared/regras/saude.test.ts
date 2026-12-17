import { describe, expect, it } from 'vitest'
import { motivoParaPausar, numeroSaudavel, type DesfechoDaAbordagem } from './saude'

const silencio: DesfechoDaAbordagem = { respondeu: false, recusou: false }
const resposta: DesfechoDaAbordagem = { respondeu: true, recusou: false }
const recusa: DesfechoDaAbordagem = { respondeu: false, recusou: true }
const repetir = (d: DesfechoDaAbordagem, n: number) => Array.from({ length: n }, () => d)

describe('numeroSaudavel', () => {
  it('menos de 10% de recusas e pelo menos uma resposta a cada 20', () => {
    expect(numeroSaudavel({ abordagens: 20, respostas: 1, recusas: 1 })).toBe(true)
    expect(numeroSaudavel({ abordagens: 10, respostas: 1, recusas: 0 })).toBe(true)
  })

  it('exatamente 10% de recusas não é saudável', () => {
    expect(numeroSaudavel({ abordagens: 30, respostas: 2, recusas: 3 })).toBe(false)
    expect(numeroSaudavel({ abordagens: 31, respostas: 2, recusas: 3 })).toBe(true)
  })

  it('menos de uma resposta a cada 20 não é saudável', () => {
    expect(numeroSaudavel({ abordagens: 21, respostas: 1, recusas: 0 })).toBe(false)
    expect(numeroSaudavel({ abordagens: 40, respostas: 2, recusas: 0 })).toBe(true)
  })

  it('semana sem abordagens não sobe de fase', () => {
    expect(numeroSaudavel({ abordagens: 0, respostas: 0, recusas: 0 })).toBe(false)
  })
})

describe('motivoParaPausar', () => {
  it('4 recusas nas últimas 30 não pausa; 5 pausam', () => {
    expect(motivoParaPausar([...repetir(resposta, 26), ...repetir(recusa, 4)])).toBeNull()
    expect(motivoParaPausar([...repetir(resposta, 25), ...repetir(recusa, 5)])).toBe('recusas')
    expect(motivoParaPausar([...repetir(recusa, 5)])).toBe('recusas')
  })

  it('recusa fora das últimas 30 não conta', () => {
    const lista = [recusa, ...repetir(resposta, 26), ...repetir(recusa, 4)]
    expect(lista).toHaveLength(31)
    expect(motivoParaPausar(lista)).toBeNull()
    expect(motivoParaPausar([...repetir(resposta, 25), ...repetir(recusa, 5)].slice(-30))).toBe(
      'recusas',
    )
  })

  it('59 sem resposta não pausa; 60 pausa por silêncio', () => {
    expect(motivoParaPausar(repetir(silencio, 59))).toBeNull()
    expect(motivoParaPausar(repetir(silencio, 60))).toBe('silencio')
  })

  it('uma resposta dentro das últimas 60 evita a pausa; fora delas, não', () => {
    expect(motivoParaPausar([resposta, ...repetir(silencio, 59)])).toBeNull()
    expect(motivoParaPausar([resposta, ...repetir(silencio, 60)])).toBe('silencio')
  })

  it('uma recusa também quebra o silêncio', () => {
    expect(motivoParaPausar([recusa, ...repetir(silencio, 59)])).toBeNull()
  })

  it('recusas têm prioridade sobre silêncio', () => {
    expect(motivoParaPausar([...repetir(silencio, 60), ...repetir(recusa, 5)])).toBe('recusas')
  })

  it('sem abordagens não pausa', () => {
    expect(motivoParaPausar([])).toBeNull()
  })
})
