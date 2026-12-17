// Quando sai o próximo aviso ao fundador de uma conversa de suporte esperando por ele: o primeiro
// na hora, os lembretes em 30 min, 2 h e a cada 4 h, só no horário comercial de Brasília; depois
// de o fundador já ter respondido, só os de 30 min e 2 h.
import { describe, expect, it } from 'vitest'
import { HORA_MS, MINUTO_MS } from '../contratos/tempo'
import { noHorarioComercial, proximoAvisoDaEspera } from './lembretes'

/** Horário de Brasília (UTC-3) em ms UTC. Novembro de 2026: dia 25 é quarta-feira. */
const brasilia = (dia: number, hora: number, minuto = 0) =>
  Date.UTC(2026, 10, dia, hora + 3, minuto)

describe('lembretes ao fundador', () => {
  it('horário comercial: segunda a sexta, das 9h às 18h (18h já é fora)', () => {
    expect(noHorarioComercial(brasilia(25, 9))).toBe(true)
    expect(noHorarioComercial(brasilia(25, 17, 59))).toBe(true)
    expect(noHorarioComercial(brasilia(25, 18))).toBe(false)
    expect(noHorarioComercial(brasilia(28, 12))).toBe(false) // sábado
  })

  it('fora do horário, o primeiro aviso sai na hora e o lembrete espera a abertura', () => {
    const sabado = brasilia(28, 22)
    expect(
      proximoAvisoDaEspera({
        desde: sabado,
        avisos: 0,
        ultimoAviso: null,
        depoisDaResposta: false,
      }),
    ).toBe(sabado)
    // O lembrete de 30 min cai no domingo: sai na segunda, às 9h.
    expect(
      proximoAvisoDaEspera({
        desde: sabado,
        avisos: 1,
        ultimoAviso: sabado,
        depoisDaResposta: false,
      }),
    ).toBe(brasilia(30, 9))
  })

  it('depois dos 2 h, a cada 4 h do último aviso; o que passaria das 18h fica para o dia seguinte', () => {
    const desde = brasilia(25, 9)
    expect(
      proximoAvisoDaEspera({
        desde,
        avisos: 3,
        ultimoAviso: desde + 2 * HORA_MS,
        depoisDaResposta: false,
      }),
    ).toBe(brasilia(25, 15))
    expect(
      proximoAvisoDaEspera({
        desde,
        avisos: 4,
        ultimoAviso: brasilia(25, 15),
        depoisDaResposta: false,
      }),
    ).toBe(brasilia(26, 9))
  })

  it('aviso de mensagem nova no meio não antecipa nem dobra o lembrete', () => {
    const desde = brasilia(25, 10)
    // Mensagem nova aos 20 min: o lembrete continua nos 30 min.
    expect(
      proximoAvisoDaEspera({
        desde,
        avisos: 2,
        ultimoAviso: desde + 20 * MINUTO_MS,
        depoisDaResposta: false,
      }),
    ).toBe(desde + 30 * MINUTO_MS)
  })

  it('espera depois da resposta do fundador: só os lembretes de 30 min e 2 h', () => {
    const desde = brasilia(25, 10)
    const espera = { desde, depoisDaResposta: true }
    expect(proximoAvisoDaEspera({ ...espera, avisos: 1, ultimoAviso: desde })).toBe(
      desde + 30 * MINUTO_MS,
    )
    expect(
      proximoAvisoDaEspera({ ...espera, avisos: 2, ultimoAviso: desde + 30 * MINUTO_MS }),
    ).toBe(desde + 2 * HORA_MS)
    expect(
      proximoAvisoDaEspera({ ...espera, avisos: 3, ultimoAviso: desde + 2 * HORA_MS }),
    ).toBeNull()
  })
})
