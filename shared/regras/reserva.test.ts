import { describe, expect, it } from 'vitest'
import { DIA_MS } from '../contratos/tempo'
import {
  conversaAtiva,
  DURACAO_DA_RESERVA_FECHADA_MS,
  fimDaReservaFechada,
  fimDosSeteDias,
  liberadoParaOutros,
  novaReserva,
  revisarReserva,
} from './reserva'
import { br } from './testes/apoio'

const inicio = br('2026-11-09T10:00')
const reserva = novaReserva(inicio)
const seteDias = inicio + 7 * DIA_MS

describe('reserva de lead', () => {
  it('dura 7 dias a partir da abordagem', () => {
    expect(reserva).toEqual({ estado: 'ativa', reservadaEm: inicio, expiraEm: seteDias })
  })

  it('antes dos 7 dias, mantém (com ou sem resposta)', () => {
    const agora = seteDias - 1
    expect(revisarReserva(reserva, { agora, conversaAtiva: false, fechado: false })).toEqual({
      acao: 'manter',
    })
    expect(revisarReserva(reserva, { agora, conversaAtiva: true, fechado: false })).toEqual({
      acao: 'manter',
    })
    expect(liberadoParaOutros(reserva, { agora, conversaAtiva: false })).toBe(false)
  })

  it('aos 7 dias sem resposta, libera', () => {
    expect(
      revisarReserva(reserva, { agora: seteDias, conversaAtiva: false, fechado: false }),
    ).toEqual({
      acao: 'liberar',
    })
    expect(liberadoParaOutros(reserva, { agora: seteDias, conversaAtiva: false })).toBe(true)
  })

  it('depois dos 7 dias em conversa ativa, segue reservada enquanto a conversa durar', () => {
    const revisao = revisarReserva(reserva, {
      agora: seteDias,
      conversaAtiva: true,
      fechado: false,
    })
    expect(revisao).toEqual({ acao: 'atualizar', reserva: { ...reserva, estado: 'em_conversa' } })
    const emConversa = { ...reserva, estado: 'em_conversa' as const }
    const depois = seteDias + 30 * DIA_MS
    expect(
      revisarReserva(emConversa, { agora: depois, conversaAtiva: true, fechado: false }),
    ).toEqual({
      acao: 'manter',
    })
    expect(liberadoParaOutros(emConversa, { agora: depois, conversaAtiva: true })).toBe(false)
    expect(
      revisarReserva(emConversa, { agora: depois, conversaAtiva: false, fechado: false }),
    ).toEqual({
      acao: 'liberar',
    })
  })

  it('fechado sai da busca de todos por 30 dias da venda, mesmo antes dos 7 dias', () => {
    const venda = inicio + DIA_MS
    const revisao = revisarReserva(reserva, { agora: venda, conversaAtiva: true, fechado: true })
    expect(revisao).toEqual({
      acao: 'atualizar',
      reserva: { ...reserva, estado: 'fechada', expiraEm: venda + 30 * DIA_MS },
    })
    expect(fimDaReservaFechada(venda)).toBe(venda + DURACAO_DA_RESERVA_FECHADA_MS)
    const fechada = { ...reserva, estado: 'fechada' as const, expiraEm: venda + 30 * DIA_MS }
    const quase = venda + 30 * DIA_MS - 1
    expect(revisarReserva(fechada, { agora: quase, conversaAtiva: false, fechado: true })).toEqual({
      acao: 'manter',
    })
    expect(liberadoParaOutros(fechada, { agora: quase, conversaAtiva: false })).toBe(false)
    // Venceram os 30 dias: libera, mesmo com a conversa ainda marcada como fechada.
    const venceu = venda + 30 * DIA_MS
    expect(revisarReserva(fechada, { agora: venceu, conversaAtiva: false, fechado: true })).toEqual(
      { acao: 'liberar' },
    )
    expect(liberadoParaOutros(fechada, { agora: venceu, conversaAtiva: false })).toBe(true)
  })

  it('fechada antiga, sem prazo, ganha os 30 dias a partir de agora', () => {
    const antiga = { ...reserva, estado: 'fechada' as const, expiraEm: null }
    const agora = inicio + 3650 * DIA_MS
    expect(revisarReserva(antiga, { agora, conversaAtiva: false, fechado: true })).toEqual({
      acao: 'atualizar',
      reserva: { ...antiga, expiraEm: agora + 30 * DIA_MS },
    })
    expect(liberadoParaOutros(antiga, { agora, conversaAtiva: false })).toBe(false)
  })

  it('nos 7 dias da abordagem nada libera, nem sem prazo nem com a conversa encerrada', () => {
    // `em_conversa` sem prazo, conversa encerrada (perdida, silêncio ou recusa) no 2º dia.
    const semPrazo = { ...reserva, estado: 'em_conversa' as const, expiraEm: null }
    const segundoDia = inicio + 2 * DIA_MS
    expect(
      revisarReserva(semPrazo, { agora: segundoDia, conversaAtiva: false, fechado: false }),
    ).toEqual({ acao: 'manter' })
    expect(liberadoParaOutros(semPrazo, { agora: seteDias - 1, conversaAtiva: false })).toBe(false)
    // Prazo gravado antes dos 7 dias também não solta o lead.
    const prazoCurto = { ...reserva, expiraEm: inicio + DIA_MS }
    expect(liberadoParaOutros(prazoCurto, { agora: segundoDia, conversaAtiva: false })).toBe(false)
    // Completados os 7 dias, libera.
    expect(liberadoParaOutros(semPrazo, { agora: seteDias, conversaAtiva: false })).toBe(true)
    expect(fimDosSeteDias(reserva)).toBe(seteDias)
  })

  it('conversa ativa = lead respondeu e a conversa não foi encerrada', () => {
    expect(conversaAtiva({ respondeuEm: null, encerradaEm: null })).toBe(false)
    expect(conversaAtiva({ respondeuEm: inicio, encerradaEm: null })).toBe(true)
    expect(conversaAtiva({ respondeuEm: inicio, encerradaEm: inicio + DIA_MS })).toBe(false)
  })
})
