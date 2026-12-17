// Conversa e controle da IA na fase A (RF23, RF29, RF70). Dono: E5 (Conversa). Tabelas
// `fila_de_aprovacao` e `entradas_inbound` (M0.3).
//
// Interface E5 → E2: `SimuladorDeConversa` (conversa simulada do onboarding, RF65) fica em
// `./onboarding`.

/**
 * Resposta do agente esperando o gestor nas 20 primeiras conversas (RF29). `recusada`: o gestor
 * descartou a resposta. `expirada`: a conversa andou (o lead escreveu de novo, alguém assumiu) e a
 * proposta perdeu o sentido.
 */
export const ESTADOS_DA_APROVACAO = [
  'pendente',
  'aprovada',
  'editada',
  'recusada',
  'expirada',
] as const
export type EstadoDaAprovacao = (typeof ESTADOS_DA_APROVACAO)[number]

/** Decisões que o gestor toma sobre uma aprovação pendente. */
export const DECISOES_DA_APROVACAO = [
  'aprovada',
  'editada',
  'recusada',
] as const satisfies readonly EstadoDaAprovacao[]
export type DecisaoDaAprovacao = (typeof DECISOES_DA_APROVACAO)[number]

/** Fase A: só WhatsApp (RF23). Chat no site e formulário na B, Instagram na C. */
export const CANAIS_DE_INBOUND = ['whatsapp'] as const
export type CanalDeInbound = (typeof CANAIS_DE_INBOUND)[number]

/** `ignorada`: contato suprimido, bloqueado ou fora do que o agente atende. */
export const ESTADOS_DA_ENTRADA_INBOUND = ['recebida', 'respondida', 'ignorada'] as const
export type EstadoDaEntradaInbound = (typeof ESTADOS_DA_ENTRADA_INBOUND)[number]

/** Onde a pessoa tocou para assumir a conversa (RF70). */
export const ORIGENS_DO_ASSUMIR = ['ficha', 'aviso', 'painel'] as const
export type OrigemDoAssumir = (typeof ORIGENS_DO_ASSUMIR)[number]
