import { describe, expect, it } from 'vitest'
import { MINUTO_MS } from '../contratos/tempo'
import {
  atrasoDaResposta,
  ATRASO_MAXIMO_DA_RESPOSTA_S,
  ATRASO_MINIMO_DA_RESPOSTA_S,
  INTERVALO_MINIMO_MS,
  MARGEM_NO_FIM_DA_JANELA_MS,
  montarAgendaDeAbordagens,
  podeIniciarAgora,
  proximoEnvio,
  sortearIntervalo,
  type EntradaDoProximoEnvio,
} from './agenda'
import { sortearEntre } from './aleatorio'
import { JANELA_PADRAO } from './janela'
import { br, sequencia } from './testes/apoio'

const MIN = () => 0
const MAX = () => 0.999999

describe('agenda efetiva das abordagens em nove horas', () => {
  it.each([
    [true, 30, MIN, 30, 6],
    [true, 30, MAX, 24, 6],
    [false, 40, MIN, 40, 6],
    [false, 40, MAX, 30, 6],
  ] as const)(
    'sessão nova %s, limite %i, sorteio %s, efetivo %i',
    (nova, limite, fonte, total, teto) => {
      const fim = 9 * 60 * MINUTO_MS
      const agenda = montarAgendaDeAbordagens(0, fim, limite, nova, fonte)
      expect(agenda).toHaveLength(total)
      for (const t of agenda) {
        expect(t).toBeLessThan(fim)
        expect(
          agenda.filter((outro) => outro >= t && outro < t + 60 * MINUTO_MS).length,
        ).toBeLessThanOrEqual(teto)
      }
      const bloco = nova ? 8 : 10
      for (let i = bloco; i < agenda.length; i += bloco) {
        expect(agenda[i]! - agenda[i - 1]!).toBeGreaterThanOrEqual((nova ? 38 : 20) * MINUTO_MS)
      }
    },
  )
})

describe('fim da janela (17:59 é fechado para o motor)', () => {
  const fim = 9 * 60 * MINUTO_MS
  const ultimoMinuto = fim - MARGEM_NO_FIM_DA_JANELA_MS

  it('a folga distribuída não põe o último horário no minuto da margem', () => {
    const agenda = montarAgendaDeAbordagens(0, fim, 5, false, MIN)
    expect(agenda).toHaveLength(5)
    expect(agenda.at(-1)).toBe(ultimoMinuto - MINUTO_MS)
  })

  it('sem distribuir, o passo que cai no minuto da margem não entra', () => {
    const abertura = ultimoMinuto - 6 * MINUTO_MS
    expect(montarAgendaDeAbordagens(abertura, fim, 3, false, MIN, false)).toEqual([abertura])
  })

  it('abertura com segundos quebrados e folga negativa não recua os horários', () => {
    // O 7º horário sai 60 minutos depois do 1º (teto por hora) e cai 30 s antes do minuto fechado:
    // a folga até um minuto antes dele é de -30 s.
    const abertura = fim - 61 * MINUTO_MS - 30_000
    const agenda = montarAgendaDeAbordagens(abertura, fim, 7, false, MIN)
    expect(agenda).toHaveLength(7)
    expect(agenda[0]).toBe(abertura)
    for (let i = 1; i < agenda.length; i++) {
      expect(agenda[i]! - agenda[i - 1]!).toBeGreaterThanOrEqual(INTERVALO_MINIMO_MS)
    }
    for (const t of agenda) {
      expect(agenda.filter((o) => o >= t && o < t + 60 * MINUTO_MS).length).toBeLessThanOrEqual(6)
      expect(t).toBeLessThan(ultimoMinuto)
    }
  })

  it('nenhum horário da agenda cai no minuto fechado, em qualquer sorteio', () => {
    for (const fonte of [MIN, MAX, sequencia(0.3, 0.7, 0.1, 0.9)]) {
      for (const limite of [2, 5, 12, 30, 40]) {
        for (const t of montarAgendaDeAbordagens(0, fim, limite, false, fonte)) {
          expect(t).toBeLessThan(ultimoMinuto)
        }
      }
    }
  })
})

describe('sorteios', () => {
  it('intervalo entre 6 e 14 minutos', () => {
    expect(sortearIntervalo(MIN)).toBe(6 * MINUTO_MS)
    expect(sortearIntervalo(MAX)).toBe(14 * MINUTO_MS)
    expect(sortearIntervalo(() => 1)).toBe(14 * MINUTO_MS)
    for (let i = 0; i < 200; i++) {
      const v = sortearIntervalo(Math.random)
      expect(v).toBeGreaterThanOrEqual(6 * MINUTO_MS)
      expect(v).toBeLessThanOrEqual(14 * MINUTO_MS)
    }
  })

  it('atraso curto da resposta', () => {
    expect(atrasoDaResposta(MIN)).toBe(ATRASO_MINIMO_DA_RESPOSTA_S)
    expect(atrasoDaResposta(MAX)).toBe(ATRASO_MAXIMO_DA_RESPOSTA_S)
    expect(ATRASO_MAXIMO_DA_RESPOSTA_S).toBeLessThanOrEqual(60)
  })

  it('fonte quebrada não escapa do intervalo', () => {
    expect(sortearEntre(() => -1, 3, 5)).toBe(3)
    expect(sortearEntre(() => Number.NaN, 3, 5)).toBe(3)
    expect(sortearEntre(() => 2, 3, 5)).toBe(5)
  })
})

describe('proximoEnvio', () => {
  const entrada = (parcial: Partial<EntradaDoProximoEnvio>): EntradaDoProximoEnvio => ({
    agora: br('2026-11-09T10:00'),
    ultimoEnvioEm: null,
    janela: JANELA_PADRAO,
    limite: 10,
    contagem: { iniciadasNoDia: 0, diaDaContagem: null },
    aleatorio: MIN,
    ...parcial,
  })

  it('sem envio anterior, pode enviar já', () => {
    expect(proximoEnvio(entrada({}))).toBe(br('2026-11-09T10:00'))
  })

  it('espera o intervalo sorteado depois do último envio', () => {
    const ultimo = br('2026-11-09T09:58')
    expect(proximoEnvio(entrada({ ultimoEnvioEm: ultimo }))).toBe(br('2026-11-09T10:04'))
    expect(proximoEnvio(entrada({ ultimoEnvioEm: ultimo, aleatorio: MAX }))).toBe(
      br('2026-11-09T10:12'),
    )
  })

  it('se o intervalo já passou, vale o agora', () => {
    expect(proximoEnvio(entrada({ ultimoEnvioEm: br('2026-11-09T09:00') }))).toBe(
      br('2026-11-09T10:00'),
    )
  })

  it('perto do fim da janela: último minuto não serve, vai para a próxima abertura', () => {
    const sexta = (h: string) => br(`2026-11-13T${h}`)
    const comUltimo = (h: string) => entrada({ agora: sexta(h), ultimoEnvioEm: sexta(h) })
    expect(proximoEnvio(comUltimo('17:52:59'))).toBe(sexta('17:58:59'))
    expect(proximoEnvio(comUltimo('17:53'))).toBe(br('2026-11-16T09:00'))
  })

  it('fora da janela, sábado e domingo vão para a abertura de segunda', () => {
    expect(proximoEnvio(entrada({ agora: br('2026-11-13T19:00') }))).toBe(br('2026-11-16T09:00'))
    expect(proximoEnvio(entrada({ agora: br('2026-11-14T10:00') }))).toBe(br('2026-11-16T09:00'))
    expect(proximoEnvio(entrada({ agora: br('2026-11-15T10:00') }))).toBe(br('2026-11-16T09:00'))
  })

  it('com sábado na janela, envia no sábado', () => {
    const janela = { ...JANELA_PADRAO, dias: [1, 2, 3, 4, 5, 6] }
    expect(proximoEnvio(entrada({ agora: br('2026-11-14T10:00'), janela }))).toBe(
      br('2026-11-14T10:00'),
    )
  })

  it('na abertura da janela soma um atraso aleatório para espalhar o primeiro envio', () => {
    // 1º sorteio: intervalo; 2º: atraso na abertura (0,5 de 0 a 480 s = 240 s)
    const aleatorio = sequencia(0, 0.5)
    expect(proximoEnvio(entrada({ agora: br('2026-11-09T07:00'), aleatorio }))).toBe(
      br('2026-11-09T09:04'),
    )
  })

  it('limite do dia cheio vai para a abertura do próximo dia de janela', () => {
    const contagem = { iniciadasNoDia: 10, diaDaContagem: '2026-11-09' }
    expect(proximoEnvio(entrada({ contagem }))).toBe(br('2026-11-10T09:00'))
    const sexta = { iniciadasNoDia: 10, diaDaContagem: '2026-11-13' }
    expect(proximoEnvio(entrada({ agora: br('2026-11-13T10:00'), contagem: sexta }))).toBe(
      br('2026-11-16T09:00'),
    )
  })

  it('uma vaga ainda no limite: envia hoje', () => {
    const contagem = { iniciadasNoDia: 9, diaDaContagem: '2026-11-09' }
    expect(proximoEnvio(entrada({ contagem }))).toBe(br('2026-11-09T10:00'))
  })

  it('contagem de outro dia não segura o envio (virada de dia)', () => {
    const contagem = { iniciadasNoDia: 10, diaDaContagem: '2026-11-09' }
    expect(proximoEnvio(entrada({ agora: br('2026-11-10T00:05'), contagem }))).toBe(
      br('2026-11-10T09:00'),
    )
  })

  it('recusa limite zero', () => {
    expect(() => proximoEnvio(entrada({ limite: 0 }))).toThrow(RangeError)
  })
})

describe('podeIniciarAgora', () => {
  const contagem = { iniciadasNoDia: 9, diaDaContagem: '2026-11-09' }
  it('dentro da janela e com vaga', () => {
    expect(
      podeIniciarAgora({
        agora: br('2026-11-09T10:00'),
        janela: JANELA_PADRAO,
        limite: 10,
        contagem,
      }),
    ).toBe(true)
  })
  it('limite cheio, fora da janela ou domingo: não', () => {
    expect(
      podeIniciarAgora({
        agora: br('2026-11-09T10:00'),
        janela: JANELA_PADRAO,
        limite: 9,
        contagem,
      }),
    ).toBe(false)
    expect(
      podeIniciarAgora({
        agora: br('2026-11-09T18:00'),
        janela: JANELA_PADRAO,
        limite: 10,
        contagem,
      }),
    ).toBe(false)
    expect(
      podeIniciarAgora({
        agora: br('2026-11-15T10:00'),
        janela: JANELA_PADRAO,
        limite: 10,
        contagem,
      }),
    ).toBe(false)
  })
})
