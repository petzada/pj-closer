import { describe, expect, it } from 'vitest'
import type { IcpDoAgente } from '../contratos/agentes'
import {
  atendeAosCriterios,
  criteriosDaBase,
  icpPadrao,
  icpValido,
  MAXIMO_DE_MUNICIPIOS_NO_ICP,
  mesesAntes,
  passaNosFiltrosDoMaps,
} from './filtros'

const AGORA = Date.parse('2026-11-20T15:00:00Z')

function icp(parcial: Partial<IcpDoAgente> = {}): IcpDoAgente {
  return { ...icpPadrao(['6920601']), ...parcial }
}

describe('validação do ICP', () => {
  it('o padrão é válido e deixa o MEI de fora', () => {
    const padrao = icpValido(icpPadrao(['6920601']))
    expect(padrao).toEqual(icpPadrao(['6920601']))
    expect(padrao?.portes).not.toContain('mei')
  })

  it('normaliza UFs, municípios e portes', () => {
    const limpo = icpValido({
      ...icp(),
      regiao: { ufs: ['SP', 'RJ', 'SP'], municipios: ['7001', '7001', '7002'], raio: null },
      portes: ['demais', 'micro'],
    })
    expect(limpo?.regiao).toEqual({ ufs: ['RJ', 'SP'], municipios: ['7001', '7002'], raio: null })
    expect(limpo?.portes).toEqual(['micro', 'demais'])
  })

  it.each([
    ['sem CNAE', { cnaes: [] }],
    ['sem porte', { portes: [] }],
    ['UF que não existe', { regiao: { ufs: ['XX'], municipios: [], raio: null } }],
    [
      'municípios demais',
      {
        regiao: {
          ufs: [],
          municipios: Array.from({ length: MAXIMO_DE_MUNICIPIOS_NO_ICP + 1 }, (_, i) => `${i + 1}`),
          raio: null,
        },
      },
    ],
    [
      'raio de zero km',
      { regiao: { ufs: [], municipios: [], raio: { municipio: '7001', km: 0 } } },
    ],
    ['idade mínima acima da máxima', { idadeMinimaMeses: 24, idadeMaximaMeses: 12 }],
    ['capital negativo', { capitalMinimoCentavos: -1 }],
    ['capital com centavo quebrado', { capitalMaximoCentavos: 10.5 }],
    ['nota acima de 5', { notaMinimaNoMaps: 5.5 }],
    ['nota com duas casas', { notaMinimaNoMaps: 4.25 }],
    ['Simples estranho', { simples: 'talvez' }],
    ['outra versão', { versao: 2 }],
  ])('recusa %s', (_caso, parcial) => {
    expect(icpValido({ ...icp(), ...parcial })).toBeNull()
  })
})

describe('critérios da base', () => {
  it('junta municípios, centro e vizinhas do raio sem repetir', () => {
    const { criterios } = criteriosDaBase(
      icp({ regiao: { ufs: ['RJ'], municipios: ['7001'], raio: { municipio: '7002', km: 30 } } }),
      AGORA,
      ['7002', '7003', '7001'],
    )
    expect(criterios.ufs).toEqual(['RJ'])
    expect(criterios.municipios).toEqual(['7001', '7002', '7003'])
  })

  it('a idade vira janela de abertura pelo calendário', () => {
    const { criterios } = criteriosDaBase(icp({ idadeMinimaMeses: 2, idadeMaximaMeses: 6 }), AGORA)
    expect(criterios.abertaAte).toBe(Date.parse('2026-09-20T15:00:00Z'))
    expect(criterios.abertaDesde).toBe(Date.parse('2026-05-20T15:00:00Z'))
  })

  it('avisa capital e Simples, que a base ainda não tem, e marca o pedido só de filiais', () => {
    expect(criteriosDaBase(icp(), AGORA).naoAplicados).toEqual([])
    const { criterios, naoAplicados } = criteriosDaBase(
      icp({ capitalMinimoCentavos: 10_000_00, simples: 'optante', matrizOuFilial: 'filial' }),
      AGORA,
    )
    expect(naoAplicados).toEqual(['capital', 'simples', 'filial'])
    expect(criterios.soFiliais).toBe(true)
  })

  it('avisa a idade fora do recorte de 12 meses', () => {
    const naoAplicados = (parcial: Partial<IcpDoAgente>) =>
      criteriosDaBase(icp(parcial), AGORA).naoAplicados
    expect(naoAplicados({ idadeMinimaMeses: 3, idadeMaximaMeses: 12 })).toEqual([])
    expect(naoAplicados({ idadeMinimaMeses: 12 })).toEqual(['idade_fora_do_recorte'])
    expect(naoAplicados({ idadeMaximaMeses: 24 })).toEqual(['idade_fora_do_recorte'])
  })

  it('meses antes no fim do mês não transbordam para o mês seguinte', () => {
    expect(mesesAntes(Date.parse('2026-03-31T10:00:00Z'), 1)).toBe(
      Date.parse('2026-02-28T10:00:00Z'),
    )
    expect(mesesAntes(Date.parse('2028-03-31T10:00:00Z'), 1)).toBe(
      Date.parse('2028-02-29T10:00:00Z'),
    )
    expect(mesesAntes(Date.parse('2026-01-31T10:00:00Z'), 2)).toBe(
      Date.parse('2025-11-30T10:00:00Z'),
    )
    expect(mesesAntes(Date.parse('2026-11-20T15:00:00Z'), 14)).toBe(
      Date.parse('2025-09-20T15:00:00Z'),
    )
  })

  it('a conferência em memória segue a mesma regra', () => {
    const { criterios } = criteriosDaBase(
      icp({ regiao: { ufs: ['SP'], municipios: ['7001'], raio: null }, idadeMaximaMeses: 3 }),
      AGORA,
    )
    const empresa = { cnae: '6920601', porte: 'micro' as const, abertaEm: AGORA }
    expect(atendeAosCriterios(criterios, { ...empresa, municipio: '7001', uf: 'RJ' })).toBe(true)
    expect(atendeAosCriterios(criterios, { ...empresa, municipio: '9999', uf: 'SP' })).toBe(true)
    expect(atendeAosCriterios(criterios, { ...empresa, municipio: '9999', uf: 'RJ' })).toBe(false)
    expect(
      atendeAosCriterios(criterios, {
        ...empresa,
        municipio: '7001',
        uf: 'RJ',
        abertaEm: Date.parse('2026-01-01T00:00:00Z'),
      }),
    ).toBe(false)
    expect(
      atendeAosCriterios(criterios, { ...empresa, porte: 'mei', municipio: '7001', uf: 'RJ' }),
    ).toBe(false)
  })
})

describe('filtros do Maps', () => {
  const ficha = { temSite: true, nota: 4.5, avaliacoes: 30 }

  it('sem filtro, passa até sem ficha', () => {
    expect(passaNosFiltrosDoMaps(icp(), null)).toBe(true)
  })

  it('site, nota e avaliações mínimas', () => {
    expect(passaNosFiltrosDoMaps(icp({ site: 'com_site' }), ficha)).toBe(true)
    expect(passaNosFiltrosDoMaps(icp({ site: 'sem_site' }), ficha)).toBe(false)
    expect(passaNosFiltrosDoMaps(icp({ notaMinimaNoMaps: 4.5 }), ficha)).toBe(true)
    expect(passaNosFiltrosDoMaps(icp({ notaMinimaNoMaps: 4.6 }), ficha)).toBe(false)
    expect(passaNosFiltrosDoMaps(icp({ avaliacoesMinimasNoMaps: 31 }), ficha)).toBe(false)
  })

  it('quem pede um dado do Maps não aceita empresa sem ele', () => {
    expect(passaNosFiltrosDoMaps(icp({ site: 'sem_site' }), null)).toBe(false)
    expect(passaNosFiltrosDoMaps(icp({ notaMinimaNoMaps: 1 }), { ...ficha, nota: null })).toBe(
      false,
    )
  })
})
