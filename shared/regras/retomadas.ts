// Retomada de quem não respondeu: uma só, 2 dias depois da abordagem, em horário comercial; depois
// a conversa encerra. A 2ª retomada saiu na entrega 4.2 (26/11/2026); o tipo `retomada_2` fica no
// enum por causa do histórico. Desde 08/12/2026 as retomadas contam no limite diário, ocupam os
// horários da agenda do dia como a abordagem e têm um teto próprio (um terço do limite).

import type { TipoDeEnvio } from '../contratos/campanha'
import { DIA_MS, type Instante, type NaoAntesDe } from '../contratos/tempo'
import { MARGEM_NO_FIM_DA_JANELA_MS } from './agenda'
import { mesmaHoraNaJanela, type JanelaDeEnvio } from './janela'

export const MAXIMO_DE_RETOMADAS = 1

/** Dias de espera antes da retomada, contados da abordagem. */
export const DIAS_ATE_A_RETOMADA: readonly [number] = [2]

/** Dias de espera depois da retomada sem resposta até encerrar a conversa. */
export const DIAS_ATE_ENCERRAR = 3

/**
 * Teto de retomadas por dia: um terço do limite do dia, arredondado para baixo, mínimo 1 (13 com
 * 40, 10 com 30, 8 no ritmo Equilibrado, 5 no Cuidadoso). Era metade até 08/12/2026, quando as
 * retomadas passaram a contar no limite. As retomadas acumuladas no fim de semana se espalham pela
 * semana, e as que passam do prazo vencem (`retomadaVencida`). Junto com a intercalação entre
 * retomada e abordagem (`proximoDaFila`), as abordagens do dia ficam com o espaço delas.
 */
export function tetoDeRetomadasNoDia(limiteDoDia: number): number {
  return Math.max(1, Math.floor(limiteDoDia / 3))
}

/**
 * Retomada vencida (decisão do fundador, 07/12/2026): a que fica este tanto de dias depois do
 * horário agendado sem sair é cancelada com o motivo `vencida`. Com o teto do dia e a janela
 * divididos com as abordagens, a fila crescia sem parar, e a retomada que sai com semanas de atraso
 * (conta parada, campanha pausada) não retoma conversa nenhuma. Só retomadas: a abordagem nunca vence.
 */
export const DIAS_ATE_A_RETOMADA_VENCER = 3

/**
 * A retomada agendada para `naoAntesDe` já venceu em `agora`? Exatamente `DIAS_ATE_A_RETOMADA_VENCER`
 * dias depois do horário agendado já conta como vencida (o prazo é "não antes de", como todo horário
 * do motor). Sem horário agendado, nunca vence.
 */
export function retomadaVencida(naoAntesDe: NaoAntesDe | null, agora: Instante): boolean {
  return naoAntesDe !== null && naoAntesDe + DIAS_ATE_A_RETOMADA_VENCER * DIA_MS <= agora
}

export type ProximoPassoSemResposta =
  /** O lead respondeu: não há retomada; a conversa segue com o agente. */
  | { acao: 'nenhuma' }
  | {
      acao: 'retomar'
      tipo: Extract<TipoDeEnvio, 'retomada_1'>
      naoAntesDe: NaoAntesDe
    }
  /** Encerrar a conversa por falta de resposta (`motivo_do_encerramento = 'sem_resposta'`). */
  | { acao: 'encerrar'; naoAntesDe: NaoAntesDe }

/**
 * Calendário das retomadas. "Horário comercial" é a janela de envio da conta (de segunda a
 * sábado, entre 8h e 20h no máximo). Depois dos dias de espera, a retomada mantém a hora da
 * abordagem (decisão do fundador, 07/12/2026): se cair fora da janela ou num dia sem envio, vai
 * para a mesma hora do próximo dia de envio (quinta às 15h vira segunda às 15h), e não para a
 * abertura, que juntava as retomadas às 9h (`mesmaHoraNaJanela`). O horário é "não antes de"; o
 * envio ainda respeita intervalo e teto de retomadas.
 */
export function proximoPassoSemResposta(entrada: {
  /** Retomadas já enviadas (`conversas.retomadas`). */
  retomadasFeitas: number
  /** Última mensagem iniciada pelo bot (abordagem ou retomada anterior). */
  ultimoInicioEm: Instante
  leadRespondeu: boolean
  janela: JanelaDeEnvio
}): ProximoPassoSemResposta {
  const { retomadasFeitas, ultimoInicioEm, leadRespondeu, janela } = entrada
  if (leadRespondeu) return { acao: 'nenhuma' }

  if (retomadasFeitas >= MAXIMO_DE_RETOMADAS) {
    return { acao: 'encerrar', naoAntesDe: ultimoInicioEm + DIAS_ATE_ENCERRAR * DIA_MS }
  }

  const naoAntesDe = mesmaHoraNaJanela(
    janela,
    ultimoInicioEm + DIAS_ATE_A_RETOMADA[0] * DIA_MS,
    MARGEM_NO_FIM_DA_JANELA_MS,
  )
  return { acao: 'retomar', tipo: 'retomada_1', naoAntesDe }
}
