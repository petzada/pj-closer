import { describe, expect, it } from 'vitest'
import { MAXIMO_DE_CLIENTES_POR_IMPORTACAO, separarClientesAtuais } from './clientes-atuais'

describe('clientes atuais da planilha', () => {
  it('aceita CNPJ válido ou telefone, normaliza e aponta as linhas de fora', () => {
    const { clientes, deFora } = separarClientesAtuais([
      { linha: 2, nome: '  Cliente   Um ', cnpj: '11.222.333/0001-81', telefone: '' },
      { linha: 3, nome: 'Cliente Dois', cnpj: 'não sei', telefone: '(21) 99000-1234' },
      { linha: 4, nome: 'Sem nada', cnpj: '11.222.333/0001-82', telefone: '123' },
      { linha: 5, nome: 'Repete o CNPJ', cnpj: '11222333000181', telefone: '21 99000-5678' },
      { linha: 6, nome: 'Repete o telefone', telefone: '+55 21 99000-1234' },
      { linha: 7, cnpj: '11.444.777/0001-61' },
    ])
    expect(clientes).toEqual([
      { linha: 2, nome: 'Cliente Um', cnpj: '11222333000181', telefone: null },
      { linha: 3, nome: 'Cliente Dois', cnpj: null, telefone: '5521990001234' },
      { linha: 7, nome: 'Cliente', cnpj: '11444777000161', telefone: null },
    ])
    expect(deFora).toEqual([
      { linha: 4, motivo: 'sem_cnpj_nem_telefone' },
      { linha: 5, motivo: 'repetido' },
      { linha: 6, motivo: 'repetido' },
    ])
  })

  it('recusa a importação acima do máximo', () => {
    const linhas = Array.from({ length: MAXIMO_DE_CLIENTES_POR_IMPORTACAO + 1 }, (_, i) => ({
      linha: i + 2,
      telefone: '21 99000-1234',
    }))
    expect(() => separarClientesAtuais(linhas)).toThrow(RangeError)
  })
})
