import { describe, expect, it } from 'vitest'
import {
  conferir,
  contarPorMotivo,
  deForaNoResultado,
  montarLinhas,
  palpiteDasColunas,
  pareceSemTitulos,
} from './colunas'
import type { PlanilhaLida } from './leitura'

function planilha(linhas: string[][]): PlanilhaLida {
  return {
    nomeDoArquivo: 'lista.csv',
    linhas,
    numeros: linhas.map((_, i) => i + 1),
    colunas: Math.max(...linhas.map((linha) => linha.length)),
  }
}

describe('palpite das colunas', () => {
  it('liga cada campo ao título que o sugere, sem acento nem caixa', () => {
    expect(
      palpiteDasColunas(['RAZÃO SOCIAL', 'WhatsApp', 'Município', 'Segmento', 'Obs.']),
    ).toEqual({ nome: 0, telefone: 1, cidade: 2, ramo: 3, observacao: 4 })
  })

  it('aceita o título que contém a sugestão e fica com a mais comprida', () => {
    expect(palpiteDasColunas(['Nome da cidade', 'Telefone 1', 'Nome do cliente'])).toEqual({
      nome: 2,
      telefone: 1,
      cidade: 0,
      ramo: null,
      observacao: null,
    })
  })

  it('não usa a mesma coluna duas vezes nem inventa o que não reconhece', () => {
    expect(palpiteDasColunas(['Contato', 'Código', 'Telefone'])).toEqual({
      nome: null,
      telefone: 2,
      cidade: null,
      ramo: null,
      observacao: null,
    })
  })

  it('percebe a planilha sem títulos pela primeira linha com telefone', () => {
    expect(pareceSemTitulos(['Barbearia do Zé', '(11) 98888-1234'])).toBe(true)
    expect(pareceSemTitulos(['Empresa', 'Telefone'])).toBe(false)
  })
})

describe('linhas e conferência', () => {
  const lida = planilha([
    ['Empresa', 'Telefone', 'Cidade'],
    ['Barbearia do Zé', '(11) 98888-1234', 'Santo André'],
    ['Padaria Pão Quente', '3322-11', 'Mauá'],
    ['Zé Barbeiro', '11 98888 1234', 'Santo André'],
    ['', '11977770000', 'Mauá'],
    ['Mercado do Bairro', '(11) 3333-4444 / (11) 97777-0000', ''],
  ])
  const mapa = { nome: 0, telefone: 1, cidade: 2, ramo: null, observacao: null }
  const montadas = montarLinhas(lida, mapa, false)
  const conferencia = conferir(montadas)

  it('linha sem nome fica de fora antes do envio; célula com dois números manda o celular', () => {
    expect(montadas.semNome).toEqual([5])
    expect(montadas.linhas.map((linha) => linha.linha)).toEqual([2, 3, 4, 6])
    expect(montadas.linhas.at(-1)?.telefone).toBe('5511977770000')
  })

  it('conta quem está pronta e diz por que cada uma das outras fica de fora', () => {
    expect(conferencia.prontas.map((empresa) => empresa.linha)).toEqual([2, 6])
    expect(conferencia.deFora).toEqual([
      { linha: 3, motivo: 'telefone_invalido', nome: 'Padaria Pão Quente', detalhe: '3322-11' },
      {
        linha: 4,
        motivo: 'repetida_na_planilha',
        nome: 'Zé Barbeiro',
        detalhe: 'mesmo telefone da linha 2',
      },
      { linha: 5, motivo: 'sem_nome', nome: null, detalhe: null },
    ])
  })

  it('no resultado, separa a repetida na planilha da que a conta já tinha', () => {
    const deFora = deForaNoResultado(
      {
        linhasDeFora: [
          { linha: 2, grupo: 'repetida' },
          { linha: 3, grupo: 'telefone_invalido' },
          { linha: 4, grupo: 'repetida' },
          { linha: 6, grupo: 'indisponivel' },
        ],
      },
      conferencia,
      montadas.linhas,
    )
    expect(contarPorMotivo(deFora).map(({ motivo, quantas }) => [motivo, quantas])).toEqual([
      ['ja_na_conta', 1],
      ['telefone_invalido', 1],
      ['repetida_na_planilha', 1],
      ['sem_nome', 1],
      ['indisponivel', 1],
    ])
  })
})
