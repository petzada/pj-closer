// Saúde do número: critério para subir de fase e gatilho da pausa automática.
// Pontos de partida do documento de decisões, a calibrar com dados do primeiro lote.

import type { MotivoDePausa } from '../contratos/campanha'

/** Número saudável: menos de 10% de recusas na semana... */
export const TAXA_MAXIMA_DE_RECUSA = 0.1
/** ...e pelo menos uma resposta a cada 20 abordagens. */
export const ABORDAGENS_POR_RESPOSTA = 20

/** Pausa: 5 recusas nas últimas 30 abordagens... */
export const RECUSAS_PARA_PAUSAR = 5
export const JANELA_DE_RECUSAS = 30
/** ...ou nenhuma resposta nas últimas 60. */
export const JANELA_DE_SILENCIO = 60

/**
 * Números da semana (últimos 7 dias). `abordagens` são as mensagens iniciadas pelo bot;
 * `respostas` são os leads que responderam sem recusar; `recusas` os que recusaram.
 */
export interface ResumoDaSemana {
  abordagens: number
  respostas: number
  recusas: number
}

/**
 * Número saudável para subir de fase. Sem nenhuma abordagem na semana não há evidência, e a fase
 * não sobe.
 */
export function numeroSaudavel(semana: ResumoDaSemana): boolean {
  const { abordagens, respostas, recusas } = semana
  if (abordagens <= 0) return false
  const poucasRecusas = recusas < TAXA_MAXIMA_DE_RECUSA * abordagens
  const respostasSuficientes = respostas * ABORDAGENS_POR_RESPOSTA >= abordagens
  return poucasRecusas && respostasSuficientes
}

/** Desfecho de uma abordagem, até agora. Recusa também prova que a mensagem chegou e foi lida. */
export interface DesfechoDaAbordagem {
  respondeu: boolean
  recusou: boolean
  /** Conversa da abordagem, quando há (para o aviso ao fundador mostrar o que disparou a pausa). */
  conversaId?: string | null
}

/**
 * Gatilho da pausa automática. `abordagens` em ordem cronológica (a mais recente por último).
 * Recusas têm prioridade sobre silêncio. Devolve `null` se não deve pausar.
 */
export function motivoParaPausar(
  abordagens: readonly DesfechoDaAbordagem[],
): Extract<MotivoDePausa, 'recusas' | 'silencio'> | null {
  const janelaDeRecusas = abordagens.slice(-JANELA_DE_RECUSAS)
  if (janelaDeRecusas.filter((a) => a.recusou).length >= RECUSAS_PARA_PAUSAR) return 'recusas'

  if (abordagens.length >= JANELA_DE_SILENCIO) {
    const janelaDeSilencio = abordagens.slice(-JANELA_DE_SILENCIO)
    if (!janelaDeSilencio.some((a) => a.respondeu || a.recusou)) return 'silencio'
  }
  return null
}
