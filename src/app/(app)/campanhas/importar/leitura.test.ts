import { describe, expect, it } from 'vitest'
import {
  decodificarTexto,
  ErroDeLeitura,
  extensaoDaPlanilha,
  lerCsv,
  linhasComDados,
} from './leitura'

describe('leitura do .csv', () => {
  it('separa por ponto e vírgula, como o Excel em português grava', () => {
    expect(lerCsv('Empresa;Telefone\r\nBarbearia do Zé;(11) 98888-1234\r\n')).toEqual([
      ['Empresa', 'Telefone'],
      ['Barbearia do Zé', '(11) 98888-1234'],
    ])
  })

  it('separa por vírgula, como o Google Planilhas grava', () => {
    expect(lerCsv('Empresa,Telefone\nSalão Bela,11977770000')).toEqual([
      ['Empresa', 'Telefone'],
      ['Salão Bela', '11977770000'],
    ])
  })

  it('respeita aspas: separador, quebra de linha e aspas dobradas dentro do campo', () => {
    const csv =
      'Empresa,Observação\n"Silva, Souza & Cia","disse ""volte em março""\nligar à tarde"\n'
    expect(lerCsv(csv)).toEqual([
      ['Empresa', 'Observação'],
      ['Silva, Souza & Cia', 'disse "volte em março"\nligar à tarde'],
    ])
  })

  it('tira a marca de início do arquivo (BOM) do primeiro título', () => {
    expect(lerCsv('﻿Nome;Telefone\nPet Amigo;11966665555')[0]).toEqual(['Nome', 'Telefone'])
  })

  it('lê acentos de arquivo gravado em Windows-1252 e de arquivo em UTF-8', () => {
    // "São" em Windows-1252: o ã é um byte só (0xE3), que não é UTF-8 válido.
    expect(decodificarTexto(new Uint8Array([0x53, 0xe3, 0x6f]))).toBe('São')
    expect(decodificarTexto(new TextEncoder().encode('São'))).toBe('São')
  })
})

describe('linhas com dados', () => {
  it('pula as linhas vazias e guarda o número de cada linha na planilha', () => {
    const lida = linhasComDados('lista.csv', [
      ['Empresa', 'Telefone', ''],
      ['', '', ''],
      ['  Barbearia   do Zé ', 11988881234, null],
      [],
    ])
    expect(lida.linhas).toEqual([
      ['Empresa', 'Telefone'],
      ['Barbearia do Zé', '11988881234'],
    ])
    expect(lida.numeros).toEqual([1, 3])
    expect(lida.colunas).toBe(2)
  })

  it('planilha sem nenhum dado é vazia', () => {
    expect(() => linhasComDados('lista.csv', [['', ' '], []])).toThrowError(ErroDeLeitura)
  })
})

it('só aceita .csv e .xlsx', () => {
  expect(extensaoDaPlanilha('Clientes 2026.XLSX')).toBe('.xlsx')
  expect(extensaoDaPlanilha('clientes.csv')).toBe('.csv')
  expect(extensaoDaPlanilha('clientes.xls')).toBeNull()
  expect(extensaoDaPlanilha('clientes.pdf')).toBeNull()
})
