// Garantia do 1º mês (RF54, RF76). Dono: E9 (Comercial, E9.3); o E8 mostra o progresso (E8.2) e o
// E11 lista para o dono. Tabela `garantias` (M0.3).

/** Retrato das condições da garantia (RF54), regravado a cada conferência. */
export interface CondicoesDaGarantia {
  icpAprovado: boolean
  /** Número conectado o mês inteiro, salvo queda avisada. */
  numeroConectado: boolean
  agendaConectada: boolean
  /** Empresas abordadas no mês (a condição pede ao menos 300). */
  abordadas: number
}

/**
 * Garantia do 1º mês (RF54). `em_andamento`: mês correndo. `com_reuniao`: teve reunião boa (sem
 * direito). `sem_condicoes`: não cumpriu as condições. `cumprida`: cumpriu e chegou ao fim sem
 * reunião boa (pode pedir). `pedida`, `devolvida`: o pedido e a devolução manual do fundador.
 * `fora_do_prazo`: cumpriu e não pediu em 7 dias.
 */
export const ESTADOS_DA_GARANTIA = [
  'em_andamento',
  'com_reuniao',
  'sem_condicoes',
  'cumprida',
  'pedida',
  'devolvida',
  'fora_do_prazo',
] as const
export type EstadoDaGarantia = (typeof ESTADOS_DA_GARANTIA)[number]

/**
 * Por que a garantia precisa ser avaliada de novo (evento `garantia.avaliar`). O evento leva só a
 * conta: a garantia é uma por conta (`garantias_conta_uq`), e quem trata a acha por ela; conta sem
 * garantia não faz nada.
 */
export const MOTIVOS_DA_AVALIACAO_DA_GARANTIA = ['resultado_marcado', 'fim_do_mes'] as const
export type MotivoDaAvaliacaoDaGarantia = (typeof MOTIVOS_DA_AVALIACAO_DA_GARANTIA)[number]
