import { describe, expect, it } from 'vitest'
import { decisoresPorCnpjs, escolherDecisor, nomeDePessoa, type SocioDoQsa } from './decisor'
import { qsaEmMemoria } from './testes/qsa-em-memoria'

function socio(parcial: Partial<SocioDoQsa> & { nome: string }): SocioDoQsa {
  return { tipo: 'pessoa_fisica', qualificacao: '22', entradaEm: null, ...parcial }
}

describe('decisor pelo QSA', () => {
  it('fica com o sócio-administrador, mesmo que outro sócio tenha entrado antes', () => {
    expect(
      escolherDecisor([
        socio({ nome: 'FULANO DE TESTE', entradaEm: 1 }),
        socio({ nome: 'BELTRANA DA SILVA SAURO', qualificacao: '49', entradaEm: 5 }),
      ]),
    ).toEqual({
      nome: 'Beltrana da Silva Sauro',
      primeiroNome: 'Beltrana',
      qualificacao: 'Sócio-Administrador',
    })
  })

  it('sócio-administrador pessoa jurídica não conta', () => {
    expect(
      escolherDecisor([
        socio({ nome: 'HOLDING DE TESTE LTDA', tipo: 'pessoa_juridica', qualificacao: '49' }),
        socio({ nome: 'CICLANO DE TESTE' }),
      ])?.nome,
    ).toBe('Ciclano de Teste')
  })

  it('sem sócio-administrador, o primeiro sócio pessoa física pela entrada; empate, o arquivo', () => {
    expect(
      escolherDecisor([
        socio({ nome: 'SEM DATA DE TESTE' }),
        socio({ nome: 'MAIS NOVO DE TESTE', entradaEm: 20 }),
        socio({ nome: 'MAIS ANTIGO DE TESTE', entradaEm: 10, qualificacao: '05' }),
      ]),
    ).toEqual({ nome: 'Mais Antigo de Teste', primeiroNome: 'Mais', qualificacao: 'Administrador' })
    expect(
      escolherDecisor([socio({ nome: 'PRIMEIRA DE TESTE' }), socio({ nome: 'SEGUNDA DE TESTE' })])
        ?.nome,
    ).toBe('Primeira de Teste')
  })

  it('sem sócio pessoa física, segue sem nome', () => {
    expect(escolherDecisor([])).toBeNull()
    expect(
      escolherDecisor([
        socio({ nome: 'EMPRESA SOCIA DE TESTE LTDA', tipo: 'pessoa_juridica' }),
        socio({ nome: 'TEST ABROAD', tipo: 'estrangeiro', qualificacao: '49' }),
        socio({ nome: '***123456**' }),
      ]),
    ).toBeNull()
  })

  it('limpa o nome como nome de pessoa', () => {
    expect(nomeDePessoa("  JOÃO  DOS SANTOS-PEREIRA D'ÁVILA 123 ")).toBe(
      "João dos Santos-Pereira D'Ávila",
    )
    expect(nomeDePessoa('Maria Já Escrita')).toBe('Maria Já Escrita')
  })

  it('lê o QSA da lista toda numa ida e devolve null para quem não tem decisor', async () => {
    const qsa = qsaEmMemoria({
      '11000000000101': [socio({ nome: 'FULANA DE TESTE', qualificacao: '49' })],
      '11000000000102': [socio({ nome: 'SOCIA DE TESTE LTDA', tipo: 'pessoa_juridica' })],
    })
    const decisores = await decisoresPorCnpjs(qsa, [
      '11000000000101',
      '11000000000102',
      '11000000000103',
      '11000000000101',
    ])
    expect(Object.fromEntries([...decisores].map(([cnpj, d]) => [cnpj, d?.nome ?? null]))).toEqual({
      '11000000000101': 'Fulana de Teste',
      '11000000000102': null,
      '11000000000103': null,
    })
    expect(qsa.leituras).toEqual([['11000000000101', '11000000000102', '11000000000103']])
  })
})
