// Webhook da conta (RF48). Dono: E8 (Resultado, E8.4). Tabelas `webhooks` e
// `entregas_de_webhook` (M0.3).
//
// O motor põe a entrega na fila (uma por webhook que assina o evento, chave única por webhook) e
// tenta entregar pelo evento `webhook.entregar` (`./eventos`). O corpo é assinado com o segredo do
// webhook (HMAC-SHA-256 em `CABECALHO_DA_ASSINATURA_DO_WEBHOOK`).
import type { ResultadoDoDesfecho, MotivoDaReuniaoRuim } from './desfecho'
import type { Instante } from './tempo'

/** Eventos que o webhook da conta recebe (RF48). */
export const EVENTOS_DO_WEBHOOK = ['desfecho_criado', 'resultado_marcado'] as const
export type EventoDoWebhook = (typeof EVENTOS_DO_WEBHOOK)[number]

/** `desistiu`: passou do teto de novas tentativas. */
export const ESTADOS_DA_ENTREGA_DE_WEBHOOK = ['pendente', 'entregue', 'falhou', 'desistiu'] as const
export type EstadoDaEntregaDeWebhook = (typeof ESTADOS_DA_ENTREGA_DE_WEBHOOK)[number]

/** Cabeçalho com a assinatura do corpo (`sha256=<hex>`). */
export const CABECALHO_DA_ASSINATURA_DO_WEBHOOK = 'x-pjcloser-assinatura'
/** Cabeçalho com a chave idempotente da entrega (igual a `CorpoDoWebhook.id`). */
export const CABECALHO_DA_CHAVE_DO_WEBHOOK = 'x-pjcloser-entrega'

/** O desfecho como vai ao cliente. Só dados da conta dele; nada da plataforma. */
export interface DesfechoNoWebhook {
  id: string
  tipo: 'reuniao'
  inicioEm: Instante | null
  fimEm: Instante | null
  /** Link do Meet, endereço ou telefone. */
  local: string | null
  agente: { id: string; nome: string }
  responsavel: { id: string; nome: string; email: string } | null
  empresa: {
    cnpj: string | null
    nome: string
    telefone: string | null
    email: string | null
  }
}

/**
 * Chave idempotente da entrega, o único formato aceito (`entregas_de_webhook.chave` e
 * `CorpoDoWebhook.id`):
 * - `desfecho_criado:<desfechoId>`;
 * - `resultado_marcado:<desfechoId>:<resultadoEm>`, com `resultadoEm` RELIDO do desfecho no banco
 *   (não do evento). Remarcar o resultado muda o instante e gera outra entrega; repetir o mesmo
 *   evento não.
 */
export function chaveDaEntregaDeWebhook(
  fato:
    | { evento: 'desfecho_criado'; desfechoId: string }
    | { evento: 'resultado_marcado'; desfechoId: string; resultadoEm: Instante },
): string {
  return fato.evento === 'desfecho_criado'
    ? `desfecho_criado:${fato.desfechoId}`
    : `resultado_marcado:${fato.desfechoId}:${fato.resultadoEm}`
}

/**
 * Corpo (JSON) de `entregas_de_webhook.corpo`, igual ao que vai no POST. `id` é a chave
 * idempotente (`chaveDaEntregaDeWebhook`): o cliente deve ignorar um `id` que já recebeu, porque a
 * entrega pode se repetir.
 */
export type CorpoDoWebhook = {
  id: string
  versao: 1
  /** Quando o fato aconteceu (não a tentativa de entrega). */
  ocorridoEm: Instante
  desfecho: DesfechoNoWebhook
} & (
  | { evento: 'desfecho_criado' }
  | {
      evento: 'resultado_marcado'
      resultado: ResultadoDoDesfecho
      motivoDaReuniaoRuim: MotivoDaReuniaoRuim | null
      motivoDaPerda: string | null
    }
)
