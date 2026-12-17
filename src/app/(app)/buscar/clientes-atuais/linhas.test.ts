import { describe, expect, it } from 'vitest'
import { montarLinhasDosClientes, previaDosClientes, semTitulosNaPlanilha } from './linhas'

const planilha = {
  nomeDoArquivo: 'clientes-exemplo.csv',
  linhas: [
    ['Razão social', 'CNPJ', 'Celular'],
    ['Padaria Fictícia', '11.222.333/0001-81', ''],
    ['Mercado Modelo', '11.222.333/0001-00', ''],
    ['Oficina Teste', '', ''],
    ['Padaria de novo', '11222333000181', '(11) 90000-0001'],
  ],
  numeros: [1, 2, 3, 5, 6],
  colunas: 3,
}

describe('importar clientes atuais na tela', () => {
  it('monta as linhas com as colunas escolhidas e faz a prévia pelas regras do servidor', () => {
    expect(semTitulosNaPlanilha(planilha.linhas[0]!)).toBe(false)
    expect(semTitulosNaPlanilha(planilha.linhas[1]!)).toBe(true)
    const linhas = montarLinhasDosClientes(
      planilha,
      { nome: 0, cnpj: 1, telefone: 2, email: null },
      false,
    )
    expect(linhas[0]).toEqual({ linha: 2, nome: 'Padaria Fictícia', cnpj: '11.222.333/0001-81' })
    expect(previaDosClientes(linhas)).toEqual({
      aceitas: 1,
      porMotivo: { cnpj_invalido: 1, sem_chave: 1, repetido: 1 },
      deFora: [
        { linha: 3, motivo: 'cnpj_invalido', nome: 'Mercado Modelo' },
        { linha: 5, motivo: 'sem_chave', nome: 'Oficina Teste' },
        { linha: 6, motivo: 'repetido', nome: 'Padaria de novo' },
      ],
    })
  })
})
