import { describe, expect, it } from 'vitest'
import {
  MAXIMO_DE_CLIENTES_POR_IMPORTACAO,
  palpiteDasColunasDosClientes,
  separarClientesAtuais,
} from './clientes-atuais'

describe('clientes atuais da planilha', () => {
  it('aceita CNPJ válido ou telefone, normaliza e aponta as linhas de fora', () => {
    const { clientes, deFora } = separarClientesAtuais([
      {
        linha: 2,
        nome: '  Cliente   Um ',
        cnpj: '11.222.333/0001-81',
        telefone: '',
        email: ' Contato@Exemplo.invalid ',
      },
      { linha: 3, nome: 'Cliente Dois', cnpj: 'não sei', telefone: '(21) 99000-1234' },
      { linha: 4, nome: 'Sem nada', cnpj: '11.222.333/0001-82', telefone: '123' },
      { linha: 5, nome: 'Repete o CNPJ', cnpj: '11222333000181', telefone: '21 99000-5678' },
      { linha: 6, nome: 'Repete o telefone', telefone: '+55 21 99000-1234' },
      { linha: 7, cnpj: '11.444.777/0001-61' },
      // Só e-mail: fica de fora até a coluna da #124.
      { linha: 8, nome: 'Só e-mail', email: 'outro@exemplo.invalid' },
    ])
    expect(clientes).toEqual([
      {
        linha: 2,
        nome: 'Cliente Um',
        cnpj: '11222333000181',
        telefone: null,
        email: 'contato@exemplo.invalid',
      },
      { linha: 3, nome: 'Cliente Dois', cnpj: null, telefone: '5521990001234', email: null },
      { linha: 7, nome: 'Cliente', cnpj: '11444777000161', telefone: null, email: null },
    ])
    expect(deFora).toEqual([
      { linha: 4, motivo: 'cnpj_invalido' },
      { linha: 5, motivo: 'repetido' },
      { linha: 6, motivo: 'repetido' },
      { linha: 8, motivo: 'sem_chave' },
    ])
  })

  it('recusa a importação acima do máximo', () => {
    const linhas = Array.from({ length: MAXIMO_DE_CLIENTES_POR_IMPORTACAO + 1 }, (_, i) => ({
      linha: i + 2,
      telefone: '21 99000-1234',
    }))
    expect(() => separarClientesAtuais(linhas)).toThrow(RangeError)
  })

  it('sugere as colunas pelos títulos, uma coluna por campo', () => {
    expect(
      palpiteDasColunasDosClientes(['Razão Social', 'CNPJ', 'Celular', 'Cidade', 'E-mail']),
    ).toEqual({ nome: 0, cnpj: 1, telefone: 2, email: 4 })
    expect(palpiteDasColunasDosClientes(['Telefone 1', 'Nome do cliente'])).toEqual({
      nome: 1,
      cnpj: null,
      telefone: 0,
      email: null,
    })
  })
})
