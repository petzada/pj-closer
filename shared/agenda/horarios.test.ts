import { describe, expect, it } from 'vitest'
import { HORA_MS, MINUTO_MS } from '../contratos/tempo'
import { espalharPorTurno, horariosLivresDaAgenda } from './horarios'

/** Horário de Brasília (UTC-3) em 14/12/2026, uma segunda-feira, mais `dias`. */
const brasilia = (dias: number, hora: number, minuto = 0) =>
  Date.UTC(2026, 11, 14 + dias, hora + 3, minuto)

const horas = (livres: { inicioEm: number }[]) =>
  livres.map((l) => new Date(l.inicioEm - 3 * HORA_MS).toISOString().slice(5, 16))

describe('horários livres da agenda', () => {
  it('só no horário comercial, em passos de 30 minutos, sem encostar nos ocupados', () => {
    const livres = horariosLivresDaAgenda({
      ocupados: [
        { inicioEm: brasilia(0, 9), fimEm: brasilia(0, 10) },
        { inicioEm: brasilia(0, 10, 45), fimEm: brasilia(0, 17) },
      ],
      de: brasilia(0, 8, 10),
      ate: brasilia(0, 23),
      duracaoMinutos: 30,
    })
    // 10h às 10h30 encosta na borda do primeiro ocupado (vale); 10h30 bate no segundo; depois das
    // 17h até a reunião terminar às 18h.
    expect(horas(livres)).toEqual(['12-14T10:00', '12-14T17:00', '12-14T17:30'])
  })

  it('começa no próximo passo depois de `de`, termina até `ate` e pula o fim de semana', () => {
    const livres = horariosLivresDaAgenda({
      ocupados: [],
      de: brasilia(4, 17, 5), // sexta, 17h05
      ate: brasilia(7, 10), // segunda seguinte, 10h
      duracaoMinutos: 30,
    })
    expect(horas(livres)).toEqual(['12-18T17:30', '12-21T09:00', '12-21T09:30'])
  })

  it('a reunião longa não passa das 18h nem cabe num buraco menor que ela', () => {
    const livres = horariosLivresDaAgenda({
      ocupados: [
        { inicioEm: brasilia(0, 9), fimEm: brasilia(0, 16) },
        { inicioEm: brasilia(0, 16, 45), fimEm: brasilia(0, 17) },
      ],
      de: brasilia(0, 0),
      ate: brasilia(1, 0),
      duracaoMinutos: 60,
    })
    expect(horas(livres)).toEqual(['12-14T17:00'])
  })

  it('espalha: o primeiro horário de cada turno de cada dia', () => {
    const livres = horariosLivresDaAgenda({
      ocupados: [],
      de: brasilia(0, 11),
      ate: brasilia(1, 18),
      duracaoMinutos: 30,
    })
    expect(horas(espalharPorTurno(livres))).toEqual([
      '12-14T11:00',
      '12-14T12:00',
      '12-15T09:00',
      '12-15T12:00',
    ])
  })

  it('duração ou janela vazia não devolvem nada', () => {
    expect(
      horariosLivresDaAgenda({ ocupados: [], de: 10, ate: 10 + MINUTO_MS, duracaoMinutos: 30 }),
    ).toEqual([])
    expect(
      horariosLivresDaAgenda({
        ocupados: [],
        de: brasilia(0, 9),
        ate: brasilia(0, 18),
        duracaoMinutos: 0,
      }),
    ).toEqual([])
  })
})
