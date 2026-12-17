// Teto de mensagens do bot por conversa.

import type { EstagioDoFunil } from '../contratos/funil'

/** Cerca de 15 mensagens do bot sem chegar a interesse; depois a conversa passa para o usuário. */
export const TETO_DE_MENSAGENS_DO_BOT = 15

/** Estágios em que o lead ainda não chegou a interesse. */
const ANTES_DO_INTERESSE: readonly EstagioDoFunil[] = ['na_fila', 'abordado', 'respondeu']

/**
 * O bot já mandou o máximo nesta conversa sem chegar a interesse? Conta toda mensagem do bot
 * (`conversas.mensagens_do_bot`: abordagem, retomadas e respostas). Se `true`, o bot não envia a
 * próxima e passa a conversa ao usuário (motivo `teto_de_mensagens`).
 */
export function atingiuTetoDeMensagens(mensagensDoBot: number, estagio: EstagioDoFunil): boolean {
  return ANTES_DO_INTERESSE.includes(estagio) && mensagensDoBot >= TETO_DE_MENSAGENS_DO_BOT
}

/**
 * Pausa do bot depois de uma mensagem que o usuário digitou no próprio WhatsApp (decisão de
 * 17/11/2026): 24 horas, reiniciadas a cada nova mensagem humana.
 */
export const PAUSA_APOS_MENSAGEM_HUMANA_MS = 24 * 60 * 60 * 1000

/**
 * A pausa com prazo já acabou? Só vale para a conversa calada por mensagem do aparelho
 * (`pausadoAte` preenchido); sem prazo, o bot só volta pelo botão "devolver ao bot".
 */
export function pausaDoBotAcabou(
  conversa: { falando: 'bot' | 'usuario'; pausadoAte: number | null },
  agora: number,
): boolean {
  return (
    conversa.falando === 'usuario' && conversa.pausadoAte !== null && conversa.pausadoAte <= agora
  )
}
