// Cadência da fase A (RF19): só passos de WhatsApp. A abertura e até 2 retomadas para quem não
// respondeu, dentro de 7 a 10 dias, e parada em qualquer resposta (o "não" inclusive: quem responde
// sai da cadência e a conversa segue com o agente, que trata a saída no E5).
//
//   dia 0  abertura
//   dia 3  1ª retomada (3 dias depois da abertura)
//   dia 7  2ª retomada (4 dias depois da 1ª): a última mensagem sai no 7º dia
//   dia 10 encerramento por silêncio (3 dias depois da 2ª): a cadência fecha no 10º dia
//
// Os dias são corridos, e cada retomada cai na janela do agente: se o dia não tem envio (fim de
// semana), ela vai para o próximo dia de envio, na mesma hora. Uma abertura na quarta ou na quinta
// estica pelos fins de semana, e o encerramento pode chegar ao 12º dia (decisão do orquestrador).
//
// Substitui, para o motor da campanha, a regra herdada de uma retomada só
// (`shared/regras/retomadas.ts`, só leitura para o E4). O horário segue a regra herdada: depois
// dos dias de espera, a retomada mantém a hora da mensagem anterior na janela do agente
// (`mesmaHoraNaJanela`); é "não antes de", e o envio ainda respeita intervalo e teto de retomadas.
//
// Na fase B o gestor intercala WhatsApp, e-mail e ligação: aí os passos deixam de ser só estes.
import type { TipoDeEnvio } from '../contratos/campanha'
import { DIA_MS, type Instante, type NaoAntesDe } from '../contratos/tempo'
import { MARGEM_NO_FIM_DA_JANELA_MS } from '../regras/agenda'
import { mesmaHoraNaJanela, type JanelaDeEnvio } from '../regras/janela'

/** Tipos de retomada, na ordem. */
export const TIPOS_DAS_RETOMADAS = [
  'retomada_1',
  'retomada_2',
] as const satisfies readonly TipoDeEnvio[]
export type RetomadaDaCadencia = (typeof TIPOS_DAS_RETOMADAS)[number]

/** Retomadas da fase A: até 2. */
export const MAXIMO_DE_RETOMADAS_DA_CADENCIA = TIPOS_DAS_RETOMADAS.length

/**
 * Dias de espera antes de cada retomada, contados da mensagem anterior (a abertura, depois a 1ª
 * retomada): a 1ª no 3º dia e a 2ª no 7º.
 */
export const DIAS_ENTRE_AS_RETOMADAS: readonly [number, number] = [3, 4]

/** Dias depois da última retomada sem resposta até encerrar a conversa: no 10º dia. */
export const DIAS_ATE_ENCERRAR_A_CADENCIA = 3

/** Dia (contado da abertura) da última mensagem e do encerramento: os "7 a 10 dias" do RF19. */
export const DIA_DA_ULTIMA_MENSAGEM = DIAS_ENTRE_AS_RETOMADAS[0] + DIAS_ENTRE_AS_RETOMADAS[1]
export const DIA_DO_ENCERRAMENTO = DIA_DA_ULTIMA_MENSAGEM + DIAS_ATE_ENCERRAR_A_CADENCIA

export type PassoDaCadencia =
  /** O lead respondeu (qualquer resposta, o "não" inclusive): a cadência para. */
  | { acao: 'nenhuma' }
  | { acao: 'retomar'; tipo: RetomadaDaCadencia; naoAntesDe: NaoAntesDe }
  /** Encerrar a conversa por falta de resposta (`motivo_do_encerramento = 'sem_resposta'`). */
  | { acao: 'encerrar'; naoAntesDe: NaoAntesDe }

/** Quantas retomadas a mensagem deste tipo representa (a abertura e o acompanhamento, nenhuma). */
export function retomadasDoTipo(tipo: TipoDeEnvio): number {
  const indice = (TIPOS_DAS_RETOMADAS as readonly TipoDeEnvio[]).indexOf(tipo)
  return indice + 1
}

/**
 * O próximo passo de quem não respondeu, depois da última mensagem iniciada pelo agente (a
 * abertura ou uma retomada). `retomadasFeitas`: as que já saíram.
 */
export function proximoPassoDaCadencia(entrada: {
  retomadasFeitas: number
  /** Última mensagem iniciada pelo agente (abertura ou retomada anterior). */
  ultimoInicioEm: Instante
  leadRespondeu: boolean
  janela: JanelaDeEnvio
}): PassoDaCadencia {
  const { retomadasFeitas, ultimoInicioEm, leadRespondeu, janela } = entrada
  if (leadRespondeu) return { acao: 'nenhuma' }
  const feitas = Math.max(0, Math.floor(retomadasFeitas))
  if (feitas >= MAXIMO_DE_RETOMADAS_DA_CADENCIA) {
    return { acao: 'encerrar', naoAntesDe: ultimoInicioEm + DIAS_ATE_ENCERRAR_A_CADENCIA * DIA_MS }
  }
  const naoAntesDe = mesmaHoraNaJanela(
    janela,
    ultimoInicioEm + DIAS_ENTRE_AS_RETOMADAS[feitas] * DIA_MS,
    MARGEM_NO_FIM_DA_JANELA_MS,
  )
  return { acao: 'retomar', tipo: TIPOS_DAS_RETOMADAS[feitas], naoAntesDe }
}
