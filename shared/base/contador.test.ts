import { describe, expect, it } from 'vitest'
import {
  detectarContadores,
  ehContatoDeContador,
  LIMITE_PADRAO_DO_CONTADOR,
  limiteDoContadorValido,
  type ContatoDeEmpresa,
} from './contador'
import { contagemEmMemoria } from './testes/contagem-em-memoria'

function contatos(quantas: number, contato: Omit<ContatoDeEmpresa, 'empresa'>, prefixo = 'cnpj') {
  return Array.from({ length: quantas }, (_, i) => ({ empresa: `${prefixo}-${i}`, ...contato }))
}

describe('detecção de contador', () => {
  it('o limite é configurável e cai no padrão quando inválido', () => {
    expect(LIMITE_PADRAO_DO_CONTADOR).toBe(5)
    expect(limiteDoContadorValido('3')).toBe(3)
    expect(limiteDoContadorValido(null)).toBe(5)
    expect(limiteDoContadorValido('1')).toBe(5)
    expect(limiteDoContadorValido('2.5')).toBe(5)
    expect(limiteDoContadorValido('abc')).toBe(5)
  })

  it('marca o contato que chega ao limite de empresas diferentes, e só ele', async () => {
    const lista = [
      ...contatos(3, { telefone: '55 (21) 3000-0001' }),
      ...contatos(2, { telefone: '552130000002' }),
      // O mesmo telefone sem DDI conta junto.
      ...contatos(1, { telefone: '(21) 3000-0001' }, 'sem-ddi'),
      ...contatos(3, { email: 'Escritorio@Contabil.Teste ' }, 'outra'),
    ]
    expect(await detectarContadores(lista, 3)).toEqual({
      telefones: ['552130000001'],
      emails: ['escritorio@contabil.teste'],
    })
    expect(await detectarContadores(lista, 4)).toEqual({ telefones: ['552130000001'], emails: [] })
    expect(await detectarContadores(lista, 5)).toEqual({ telefones: [], emails: [] })
  })

  it('a mesma empresa com o contato repetido conta uma vez', async () => {
    const lista = contatos(1, { telefone: '552130000003' })
    expect((await detectarContadores([...lista, ...lista, ...lista], 2)).telefones).toEqual([])
  })

  it('vale a maior contagem entre a lista e a base', async () => {
    const base = contagemEmMemoria({
      telefones: { '552130000004': 7 },
      emails: { 'dono@empresa.teste': 1 },
    })
    const lista = [
      ...contatos(1, { telefone: '552130000004', email: 'dono@empresa.teste' }),
      ...contatos(1, { telefone: '552130000005' }),
    ]
    expect(await detectarContadores(lista, 5, base)).toEqual({
      telefones: ['552130000004'],
      emails: [],
    })
  })

  it('confere o contato de uma empresa contra os achados', () => {
    const achados = { telefones: ['552130000006'], emails: ['contador@teste.invalid'] }
    expect(ehContatoDeContador({ telefone: '+55 21 3000-0006' }, achados)).toBe(true)
    expect(ehContatoDeContador({ telefone: '21 3000-0006' }, achados)).toBe(true)
    expect(ehContatoDeContador({ email: 'CONTADOR@teste.invalid' }, achados)).toBe(true)
    expect(ehContatoDeContador({ telefone: '552130000007', email: null }, achados)).toBe(false)
  })
})
