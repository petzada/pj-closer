import { describe, expect, it } from 'vitest'
import { PORTES_DA_RECEITA } from '../../contratos/receita'
import {
  CASOS_DE_CELULAR,
  CASOS_DE_CNAE,
  CASOS_DE_DATA,
  CASOS_DE_MEI,
  CASOS_DE_NATUREZA,
  CASOS_DE_PORTE,
  CASOS_DE_RAZAO_SOCIAL,
  CASOS_DE_TELEFONE,
  CASOS_DE_TELEFONES_FINAIS,
  CASOS_DE_TITULAR,
} from './casos'
import {
  cnaeAceito,
  dataDaReceita,
  eCelular,
  eMei,
  inicioDaJanela,
  MACROS_DO_DUCKDB,
  naturezaEmpresarial,
  nomeNormalizado,
  nomeParaExibir,
  normalizarTelefone,
  porteDaReceita,
  primeiroNomeDoTitular,
  razaoSocialSemCpf,
  telefonesFinais,
} from './regras'

describe('regras do recorte da Receita', () => {
  it.each(CASOS_DE_TELEFONE)('telefone $ddd $numero → $esperado', ({ ddd, numero, esperado }) => {
    expect(normalizarTelefone(ddd, numero)).toBe(esperado)
  })

  it.each(CASOS_DE_CELULAR)('celular $telefone → $esperado', ({ telefone, esperado }) => {
    expect(eCelular(telefone)).toBe(esperado)
  })

  it.each(CASOS_DE_TELEFONES_FINAIS)('telefones finais $a e $b', ({ a, b, esperado }) => {
    expect(telefonesFinais(a, b)).toEqual(esperado)
  })

  it.each(CASOS_DE_NATUREZA)('natureza $natureza → $esperado', ({ natureza, esperado }) => {
    expect(naturezaEmpresarial(natureza)).toBe(esperado)
  })

  it.each(CASOS_DE_CNAE)('CNAE $cnae → $esperado', ({ cnae, esperado }) => {
    expect(cnaeAceito(cnae)).toBe(esperado)
  })

  it.each(CASOS_DE_DATA)('data $texto → $esperado', ({ texto, esperado }) => {
    expect(dataDaReceita(texto)).toBe(esperado)
  })

  it.each(CASOS_DE_MEI)(
    'MEI $opcao $dataDeOpcao $dataDeExclusao → $esperado',
    ({ opcao, dataDeOpcao, dataDeExclusao, referencia, esperado }) => {
      expect(eMei(opcao, dataDeOpcao, dataDeExclusao, dataDaReceita(referencia)!)).toBe(esperado)
    },
  )

  it.each(CASOS_DE_PORTE)('porte $codigo (MEI $mei) → $esperado', ({ codigo, mei, esperado }) => {
    expect(porteDaReceita(codigo, mei)).toBe(esperado)
    expect(PORTES_DA_RECEITA).toContain(porteDaReceita(codigo, mei))
  })

  it.each(CASOS_DE_RAZAO_SOCIAL)(
    'razão social sem CPF: $razao',
    ({ razao, natureza, esperado }) => {
      expect(razaoSocialSemCpf(razao, natureza)).toBe(esperado)
    },
  )

  it.each(CASOS_DE_TITULAR)(
    'titular de $razao ($natureza) → $esperado',
    ({ razao, natureza, esperado }) => {
      expect(primeiroNomeDoTitular(razao, natureza)).toBe(esperado)
    },
  )

  it('normaliza o nome do município para a busca por prefixo', () => {
    expect(nomeNormalizado('  São João  del-Rei ')).toBe('sao joao del-rei')
    expect(nomeNormalizado('SANTO ANDRÉ')).toBe('santo andre')
  })

  it('monta o nome de exibição quando o IBGE não traz o acento', () => {
    expect(nomeParaExibir('SAO JOAO DA BOA VISTA')).toBe('Sao Joao da Boa Vista')
    expect(nomeParaExibir('DE ITAPEVA')).toBe('De Itapeva')
  })

  it('calcula o início da janela', () => {
    expect(inicioDaJanela(Date.UTC(2026, 10, 15), 365)).toBe(Date.UTC(2025, 10, 15))
  })

  it('as macros do DuckDB cobrem todas as regras', () => {
    for (const macro of [
      'rf_telefone',
      'rf_celular',
      'rf_telefone_1',
      'rf_telefone_2',
      'rf_natureza_empresarial',
      'rf_cnae_aceito',
      'rf_data',
      'rf_mei',
      'rf_porte',
      'rf_razao_social',
      'rf_primeiro_nome',
    ]) {
      expect(MACROS_DO_DUCKDB).toContain(`MACRO ${macro}(`)
    }
  })
})
