import { describe, expect, it } from 'vitest'
import { br } from '../regras/testes/apoio'
import {
  buscasDoLimite,
  CHAMADAS_POR_MES,
  CHAMADAS_POR_MES_ANTIGAS,
  dataDaRenovacao,
  mensagemDeAvisoDaCota,
  mensagemDeCotaEsgotada,
  mesDaCota,
  situacaoDaCota,
} from './busca'

const AGORA = br('2026-11-15T10:00')

describe('mesDaCota', () => {
  it('conta pelo mês de Brasília, não pelo de UTC', () => {
    // 31/10 às 22h em Brasília já é 1º/11 em UTC, mas ainda é outubro para a cota.
    const fimDeOutubro = br('2026-10-31T22:00')
    expect(mesDaCota(fimDeOutubro)).toEqual({
      inicio: br('2026-10-01T00:00'),
      fim: br('2026-11-01T00:00'),
    })
    expect(mesDaCota(br('2026-11-01T00:00')).inicio).toBe(br('2026-11-01T00:00'))
  })

  it('vira o ano em dezembro', () => {
    expect(mesDaCota(br('2026-12-31T23:59')).fim).toBe(br('2027-01-01T00:00'))
  })
})

describe('situacaoDaCota', () => {
  it('usa 300 chamadas por mês', () => {
    expect(CHAMADAS_POR_MES).toBe(300)
    expect(situacaoDaCota({ usadas: 0, papel: 'cliente', agora: AGORA })).toEqual({
      nivel: 'livre',
      usadas: 0,
      limite: 300,
      restantes: 300,
      percentual: 0,
      renovaEm: br('2026-12-01T00:00'),
      podeBuscar: true,
    })
  })

  it('avisa a partir de 80%', () => {
    expect(situacaoDaCota({ usadas: 239, papel: 'cliente', agora: AGORA }).nivel).toBe('livre')
    const aviso = situacaoDaCota({ usadas: 240, papel: 'cliente', agora: AGORA })
    expect(aviso).toMatchObject({
      nivel: 'aviso',
      percentual: 80,
      restantes: 60,
      podeBuscar: true,
    })
    expect(situacaoDaCota({ usadas: 299, papel: 'cliente', agora: AGORA }).nivel).toBe('aviso')
  })

  it('esgota no limite e recusa a busca nova', () => {
    const esgotada = situacaoDaCota({ usadas: 300, papel: 'cliente', agora: AGORA })
    expect(esgotada).toMatchObject({ nivel: 'esgotada', restantes: 0, percentual: 100 })
    expect(esgotada.podeBuscar).toBe(false)
    // A última busca pode passar um pouco do limite (até 3 chamadas): nada fica negativo.
    expect(situacaoDaCota({ usadas: 602, papel: 'cliente', agora: AGORA })).toMatchObject({
      restantes: 0,
      percentual: 100,
      podeBuscar: false,
    })
  })

  it('a conta do fundador não tem cota', () => {
    const fundador = situacaoDaCota({ usadas: 5000, papel: 'fundador', agora: AGORA })
    expect(fundador).toMatchObject({ nivel: 'ilimitada', limite: null, podeBuscar: true })
  })

  it('o limite é trocável', () => {
    expect(situacaoDaCota({ usadas: 200, papel: 'cliente', agora: AGORA, limite: 200 }).nivel).toBe(
      'esgotada',
    )
  })
})

describe('mensagens', () => {
  it('a data da renovação sai por extenso', () => {
    expect(dataDaRenovacao(br('2026-12-01T00:00'))).toBe('1º de dezembro')
    expect(dataDaRenovacao(br('2027-01-01T00:00'))).toBe('1º de janeiro')
  })

  it('cota esgotada diz quando renova e que as buscas anteriores continuam', () => {
    const texto = mensagemDeCotaEsgotada(
      situacaoDaCota({ usadas: 300, papel: 'cliente', agora: AGORA }),
    )
    expect(texto).toContain('1º de dezembro')
    expect(texto).toContain('buscas que você já fez continuam disponíveis')
  })

  it('aviso só no nível de aviso', () => {
    expect(
      mensagemDeAvisoDaCota(situacaoDaCota({ usadas: 270, papel: 'cliente', agora: AGORA })),
    ).toBe('Você já usou 90% das buscas deste mês. A cota renova em 1º de dezembro.')
    expect(
      mensagemDeAvisoDaCota(situacaoDaCota({ usadas: 10, papel: 'cliente', agora: AGORA })),
    ).toBeNull()
  })
})

describe('buscasDoLimite', () => {
  it('mostra a cota em buscas: 300 chamadas são 100 buscas, e a cota antiga, 200', () => {
    expect(buscasDoLimite({ limite: CHAMADAS_POR_MES })).toBe(100)
    expect(buscasDoLimite({ limite: CHAMADAS_POR_MES_ANTIGAS })).toBe(200)
  })

  it('não tem número na conta sem cota', () => {
    expect(buscasDoLimite({ limite: null })).toBeNull()
  })
})
