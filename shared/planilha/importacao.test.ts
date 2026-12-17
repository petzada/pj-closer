import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA } from '../contratos/planilha'
import { cabemNaFilaDeImportadas, separarLinhas } from './importacao'

describe('separar as linhas da planilha', () => {
  it('normaliza o telefone, limpa os campos e tira o inválido e o repetido dentro da planilha', () => {
    const { empresas, deFora } = separarLinhas([
      {
        linha: 2,
        nome: '  Barbearia   do Zé ',
        telefone: '(11) 98765-4321',
        cidade: ' São Paulo ',
        ramo: 'barbearia',
        observacao: '   ',
      },
      { linha: 3, nome: 'Padaria', telefone: '1234' },
      { linha: 4, nome: 'Zé de novo', telefone: '+55 11 98765-4321' },
      { linha: 5, nome: 'Loja fixa', telefone: '11 3333-4444' },
    ])
    expect(empresas).toEqual([
      {
        linha: 2,
        nome: 'Barbearia do Zé',
        telefone: '5511987654321',
        cidade: 'São Paulo',
        ramo: 'barbearia',
        observacao: null,
      },
      {
        linha: 5,
        nome: 'Loja fixa',
        telefone: '551133334444',
        cidade: null,
        ramo: null,
        observacao: null,
      },
    ])
    expect(deFora).toEqual([
      { linha: 3, grupo: 'telefone_invalido' },
      { linha: 4, grupo: 'repetida' },
    ])
  })

  it('a fila de importadas cabe até o teto e nunca fica negativa', () => {
    expect(cabemNaFilaDeImportadas(MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA - 3)).toBe(3)
    expect(cabemNaFilaDeImportadas(MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA + 5)).toBe(0)
  })
})
