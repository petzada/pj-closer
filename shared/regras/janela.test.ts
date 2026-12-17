import { describe, expect, it } from 'vitest'
import { DIA_MS, MINUTO_MS } from '../contratos/tempo'
import {
  diasDeCalendarioEntre,
  diaEmBrasilia,
  horarioDeBrasilia,
  meiaNoiteSeguinte,
} from './brasilia'
import {
  dentroDaJanela,
  errosDaJanela,
  JANELA_PADRAO,
  janelaValida,
  proximaAberturaDaJanela,
  type JanelaDeEnvio,
} from './janela'
import { br } from './testes/apoio'

// 2026-11-09 é segunda-feira; 14 é sábado; 15 é domingo.
const SEG_A_SAB: JanelaDeEnvio = {
  dias: [1, 2, 3, 4, 5, 6],
  inicioMinutos: 8 * 60,
  fimMinutos: 20 * 60,
}

describe('horário de Brasília', () => {
  it('usa UTC-3: 21h de Brasília ainda é o mesmo dia, embora já seja o dia seguinte em UTC', () => {
    expect(horarioDeBrasilia(br('2026-11-09T21:30'))).toEqual({
      dia: '2026-11-09',
      diaDaSemana: 1,
      minutosDoDia: 21 * 60 + 30,
    })
    expect(new Date(br('2026-11-09T21:30')).toISOString().slice(0, 10)).toBe('2026-11-10')
  })

  it('vira o dia à meia-noite de Brasília', () => {
    expect(diaEmBrasilia(br('2026-11-09T23:59:59'))).toBe('2026-11-09')
    expect(diaEmBrasilia(br('2026-11-10T00:00'))).toBe('2026-11-10')
    expect(meiaNoiteSeguinte(br('2026-11-09T23:59:59'))).toBe(br('2026-11-10T00:00'))
  })

  it('domingo é 0 e sábado é 6', () => {
    expect(horarioDeBrasilia(br('2026-11-15T12:00')).diaDaSemana).toBe(0)
    expect(horarioDeBrasilia(br('2026-11-14T12:00')).diaDaSemana).toBe(6)
  })

  it('conta dias de calendário, não períodos de 24h', () => {
    expect(diasDeCalendarioEntre(br('2026-11-09T23:59'), br('2026-11-10T00:01'))).toBe(1)
    expect(diasDeCalendarioEntre(br('2026-11-09T00:01'), br('2026-11-09T23:59'))).toBe(0)
  })
})

describe('configuração da janela', () => {
  it('o padrão é de segunda a sexta, 9h às 18h, e é válido', () => {
    expect(JANELA_PADRAO).toEqual({ dias: [1, 2, 3, 4, 5], inicioMinutos: 540, fimMinutos: 1080 })
    expect(janelaValida(JANELA_PADRAO)).toBe(true)
  })

  it('aceita o máximo: de segunda a sábado, das 8h às 20h', () => {
    expect(errosDaJanela(SEG_A_SAB)).toEqual([])
  })

  it.each([
    ['domingo', { ...JANELA_PADRAO, dias: [0, 1] }],
    ['dia 7', { ...JANELA_PADRAO, dias: [7] }],
    ['nenhum dia', { ...JANELA_PADRAO, dias: [] }],
    ['dia repetido', { ...JANELA_PADRAO, dias: [1, 1] }],
    ['início antes das 8h', { ...JANELA_PADRAO, inicioMinutos: 479 }],
    ['fim depois das 20h', { ...JANELA_PADRAO, fimMinutos: 1201 }],
    ['menos de 1 hora', { ...JANELA_PADRAO, inicioMinutos: 600, fimMinutos: 659 }],
    ['fim antes do início', { ...JANELA_PADRAO, inicioMinutos: 600, fimMinutos: 540 }],
    ['horário fracionado', { ...JANELA_PADRAO, inicioMinutos: 540.5 }],
  ])('recusa %s', (_, janela) => {
    expect(janelaValida(janela)).toBe(false)
    expect(() => dentroDaJanela(janela, br('2026-11-09T10:00'))).toThrow(RangeError)
  })

  it('aceita exatamente 1 hora', () => {
    expect(janelaValida({ ...JANELA_PADRAO, inicioMinutos: 600, fimMinutos: 660 })).toBe(true)
  })
})

describe('dentroDaJanela', () => {
  it('inclui o início e exclui o fim', () => {
    expect(dentroDaJanela(JANELA_PADRAO, br('2026-11-09T08:59:59'))).toBe(false)
    expect(dentroDaJanela(JANELA_PADRAO, br('2026-11-09T09:00'))).toBe(true)
    expect(dentroDaJanela(JANELA_PADRAO, br('2026-11-09T17:59:59'))).toBe(true)
    expect(dentroDaJanela(JANELA_PADRAO, br('2026-11-09T18:00'))).toBe(false)
  })

  it('sábado só quando configurado; domingo nunca', () => {
    expect(dentroDaJanela(JANELA_PADRAO, br('2026-11-14T10:00'))).toBe(false)
    expect(dentroDaJanela(SEG_A_SAB, br('2026-11-14T10:00'))).toBe(true)
    expect(dentroDaJanela(SEG_A_SAB, br('2026-11-15T10:00'))).toBe(false)
  })
})

describe('proximaAberturaDaJanela', () => {
  it('dentro da janela devolve o próprio instante', () => {
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T10:17'))).toBe(
      br('2026-11-11T10:17'),
    )
  })

  it('antes da abertura vai para a abertura do mesmo dia', () => {
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T07:00'))).toBe(
      br('2026-11-11T09:00'),
    )
  })

  it('no fim da janela vai para o dia seguinte', () => {
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T18:00'))).toBe(
      br('2026-11-12T09:00'),
    )
  })

  it('virada de dia em UTC (21h30 de Brasília) não confunde o dia', () => {
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T21:30'))).toBe(
      br('2026-11-12T09:00'),
    )
  })

  it('sexta à noite, sábado e domingo vão para segunda no padrão', () => {
    const segunda = br('2026-11-16T09:00')
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-13T18:00'))).toBe(segunda)
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-14T10:00'))).toBe(segunda)
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-15T23:59'))).toBe(segunda)
  })

  it('com sábado na janela, sábado abre e domingo pula para segunda', () => {
    expect(proximaAberturaDaJanela(SEG_A_SAB, br('2026-11-13T21:00'))).toBe(br('2026-11-14T08:00'))
    expect(proximaAberturaDaJanela(SEG_A_SAB, br('2026-11-14T20:00'))).toBe(br('2026-11-16T08:00'))
  })

  it('janela de um dia só espera a semana', () => {
    const soSabado = { dias: [6], inicioMinutos: 600, fimMinutos: 720 }
    expect(proximaAberturaDaJanela(soSabado, br('2026-11-14T12:00'))).toBe(br('2026-11-21T10:00'))
  })

  it('a margem no fim fecha o último minuto', () => {
    const margem = MINUTO_MS
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T17:58:59'), margem)).toBe(
      br('2026-11-11T17:58:59'),
    )
    expect(proximaAberturaDaJanela(JANELA_PADRAO, br('2026-11-11T17:59'), margem)).toBe(
      br('2026-11-12T09:00'),
    )
  })

  it('nunca devolve horário a mais de 8 dias', () => {
    const t = br('2026-11-11T19:00')
    expect(proximaAberturaDaJanela(JANELA_PADRAO, t) - t).toBeLessThan(8 * DIA_MS)
  })
})
