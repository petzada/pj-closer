// "Testar meu vendedor" (decisões do fundador, 08/12/2026, `docs/prd.md`,
// tema 3, item 4). Contrato da task 3.4: o usuário faz o papel do lead e conversa com o próprio
// vendedor, com o perfil, o estilo e as instruções reais, sem enviar WhatsApp e sem gravar conversa
// de lead. A conversa de teste mora só na tela: cada pedido manda o histórico inteiro.
//
// Teto: `TETO_DO_TESTE_DO_VENDEDOR_POR_DIA` mensagens do usuário por dia por conta (`uso_por_dia`,
// item `teste_do_vendedor`, em `./uso`). O uso de IA entra no custo da conta (`uso_por_mes`).
import type { MotivoDaPassagem } from './funil'

/** Quem fala na conversa de teste: o usuário (no papel do lead) ou o vendedor (o agente). */
export const AUTORES_DO_TESTE = ['lead', 'vendedor'] as const
export type AutorDoTeste = (typeof AUTORES_DO_TESTE)[number]

/** Uma mensagem da conversa de teste. */
export interface MensagemDoTeste {
  autor: AutorDoTeste
  texto: string
}

/** Tamanho máximo de cada mensagem que o usuário escreve no papel do lead. */
export const LIMITE_DA_MENSAGEM_DO_TESTE = 1000
/** Mensagens do histórico que o servidor aceita (as mais antigas além disso são descartadas). */
export const MAXIMO_DE_MENSAGENS_NO_TESTE = 60

/** `POST` de uma mensagem do teste. */
export interface PedidoDoTeste {
  /** Vendedor testado (conferido contra a conta da sessão). */
  vendedorId: string
  /**
   * Campanha cujo estilo (e mensagem escrita pelo usuário, se houver) vale no teste. `null`: o
   * estilo padrão do vendedor, sem campanha.
   */
  campanhaId: string | null
  /** Conversa até aqui, sem a mensagem nova. A primeira mensagem do vendedor é a abordagem. */
  historico: MensagemDoTeste[]
  /** O que o usuário escreveu agora, no papel do lead. */
  texto: string
}

/**
 * O que o vendedor faria com a mensagem, espelhando `AcaoDoAgente` (`./agente`) sem executar nada:
 * - `respondeu`: a resposta que o lead receberia;
 * - `passaria`: aqui a conversa iria para o usuário ("aqui eu te chamaria"), com o motivo, o resumo
 *   e a fala que o lead receberia (se houver);
 * - `encerraria`: recusa ou irritação, com a despedida (se houver); o número não é bloqueado;
 * - `aguardaria`: pareceu mensagem automática da empresa; o vendedor não responderia.
 */
export type RespostaDoVendedorNoTeste =
  | { tipo: 'respondeu'; texto: string }
  | { tipo: 'passaria'; motivo: MotivoDaPassagem; resumo: string; fala: string | null }
  | { tipo: 'encerraria'; despedida: string | null }
  | { tipo: 'aguardaria'; motivo: string }

/** Resposta do `POST` do teste. */
export interface RespostaDoTeste {
  resposta: RespostaDoVendedorNoTeste
  /** Mensagens que a conta ainda pode mandar hoje no teste. */
  restantesHoje: number
}

/** Rótulo da passagem na tela do teste. */
export const ROTULO_DA_PASSAGEM_NO_TESTE = 'Aqui eu te chamaria'
