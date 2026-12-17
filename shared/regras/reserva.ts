// Reserva de lead: quem abordou primeiro fica com o número por 7 dias COMPLETOS, contados da
// abordagem (`reservadaEm`), aconteça o que acontecer com a conversa (sem resposta, perdida,
// encerrada por silêncio, recusa): nesse prazo o lead não aparece na busca nem nas campanhas dos
// outros usuários (decisão do fundador, T43; é a promessa da página pública). Depois dos 7 dias:
// em conversa ativa, segue reservado enquanto ela durar; fechado, sai da busca de todos por 30 dias
// contados da venda; nos demais casos, volta à busca. A regra roda só no servidor.

import type { EstadoDaReserva } from '../contratos/campanha'
import { DIA_MS, type Instante } from '../contratos/tempo'

export const DURACAO_DA_RESERVA_MS = 7 * DIA_MS

/**
 * Venda fechada: o lead sai da busca de todos (inclusive de quem fechou) por 30 dias, contados de
 * quando a venda foi marcada. Com prazo, marcar "fechado" sem venda não tira o número da busca dos
 * outros para sempre.
 */
export const DURACAO_DA_RESERVA_FECHADA_MS = 30 * DIA_MS

/** Fim da reserva de uma venda fechada agora. */
export function fimDaReservaFechada(agora: Instante): Instante {
  return agora + DURACAO_DA_RESERVA_FECHADA_MS
}

/** Mesmo formato da tabela `reservas` (sem telefone e dono). */
export interface Reserva {
  estado: EstadoDaReserva
  reservadaEm: Instante
  /** Fim da reserva. Em `fechada`, 30 dias depois da venda (`null` só em reserva fechada antiga). */
  expiraEm: Instante | null
}

/** Reserva criada na primeira abordagem. */
export function novaReserva(agora: Instante): Reserva {
  return { estado: 'ativa', reservadaEm: agora, expiraEm: agora + DURACAO_DA_RESERVA_MS }
}

/**
 * A conversa está ativa para fins de reserva: o lead respondeu e a conversa não foi encerrada.
 * Sem resposta não segura a reserva.
 */
export function conversaAtiva(conversa: {
  respondeuEm: Instante | null
  encerradaEm: Instante | null
}): boolean {
  return conversa.respondeuEm !== null && conversa.encerradaEm === null
}

export type RevisaoDaReserva =
  | { acao: 'manter' }
  /** Grava o novo estado (e `expiraEm`). */
  | { acao: 'atualizar'; reserva: Reserva }
  /** Apaga a reserva: o lead volta à busca de todos. */
  | { acao: 'liberar' }

/** Fim dos 7 dias completos da abordagem: antes disso a reserva nunca é liberada. */
export function fimDosSeteDias(reserva: Pick<Reserva, 'reservadaEm'>): Instante {
  return reserva.reservadaEm + DURACAO_DA_RESERVA_MS
}

/**
 * O que fazer com uma reserva agora. `fechado`: o usuário marcou a venda como fechada (vale a
 * qualquer momento, inclusive antes dos 7 dias): a reserva passa a `fechada` por 30 dias e, vencida,
 * é liberada. Reserva fechada antiga, sem prazo, ganha os 30 dias a partir de agora. Nos 7 dias da
 * abordagem, nada libera a reserva.
 */
export function revisarReserva(
  reserva: Reserva,
  situacao: { agora: Instante; conversaAtiva: boolean; fechado: boolean },
): RevisaoDaReserva {
  const { agora, fechado } = situacao
  if (reserva.estado === 'fechada') {
    if (reserva.expiraEm === null)
      return { acao: 'atualizar', reserva: { ...reserva, expiraEm: fimDaReservaFechada(agora) } }
    if (agora < fimDosSeteDias(reserva) || agora < reserva.expiraEm) return { acao: 'manter' }
    return { acao: 'liberar' }
  }
  if (fechado)
    return {
      acao: 'atualizar',
      reserva: { ...reserva, estado: 'fechada', expiraEm: fimDaReservaFechada(agora) },
    }

  if (agora < fimDosSeteDias(reserva)) return { acao: 'manter' }
  const venceu = reserva.expiraEm === null || agora >= reserva.expiraEm
  if (!venceu) return { acao: 'manter' }

  if (situacao.conversaAtiva) {
    return reserva.estado === 'em_conversa'
      ? { acao: 'manter' }
      : { acao: 'atualizar', reserva: { ...reserva, estado: 'em_conversa' } }
  }
  return { acao: 'liberar' }
}

/**
 * O lead aparece na busca de quem não é dono da reserva? Só quando ela está vencida e sem
 * conversa ativa (pronta para ser liberada). Para o dono, a reserva não esconde nada.
 */
export function liberadoParaOutros(
  reserva: Reserva,
  situacao: { agora: Instante; conversaAtiva: boolean },
): boolean {
  return revisarReserva(reserva, { ...situacao, fechado: false }).acao === 'liberar'
}
