// Acompanhamento (follow-up) único de quem respondeu e parou depois de uma pergunta do bot (decisão do
// fundador, 30/11/2026). Sai um dia útil depois da pergunta, na janela de envio da conta, e conta no
// limite diário como a abordagem. Sem resposta, a conversa encerra `DIAS_ATE_ENCERRAR_APOS_O_ACOMPANHAMENTO`
// dias depois dele.

import { DIA_MS, type Instante, type NaoAntesDe } from '../contratos/tempo'
import { MARGEM_NO_FIM_DA_JANELA_MS } from './agenda'
import { proximaAberturaDaJanela, type JanelaDeEnvio } from './janela'

/** Espera mínima entre a pergunta do bot sem resposta e o acompanhamento. */
export const ESPERA_DO_ACOMPANHAMENTO_MS = DIA_MS

/** Dias de espera depois do acompanhamento sem resposta até encerrar a conversa. */
export const DIAS_ATE_ENCERRAR_APOS_O_ACOMPANHAMENTO = 3

/**
 * Quando o acompanhamento pode sair: um dia depois da pergunta do bot, na primeira abertura da
 * janela de envio da conta (os dias da janela são os dias úteis da conta). "Não antes de".
 */
export function horarioDoAcompanhamento(janela: JanelaDeEnvio, perguntaEm: Instante): NaoAntesDe {
  return proximaAberturaDaJanela(
    janela,
    perguntaEm + ESPERA_DO_ACOMPANHAMENTO_MS,
    MARGEM_NO_FIM_DA_JANELA_MS,
  )
}

/** O texto do bot termina numa pergunta (só aí o acompanhamento faz sentido)? */
export function terminaEmPergunta(texto: string | null | undefined): boolean {
  return !!texto && /\?\s*\S{0,3}\s*$/u.test(texto.trim())
}
