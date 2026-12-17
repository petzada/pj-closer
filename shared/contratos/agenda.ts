// Agenda dos responsáveis (RF6, RF32, RF33, RF34, RF39). Dono: E6 (Agenda).
//
// Interface E6 → E2 e E7: `AgendaDosResponsaveis` diz se o responsável tem agenda conectada (o
// onboarding exige ao menos uma, RF6) e quais horários estão livres (a roleta do E7 e o agente do
// E5 oferecem 2 ou 3 opções em até 72 horas, RF32, RF39). Dublê para teste:
// `agendaDosResponsaveisDeTeste` em `./dubles`.
import type { Instante } from './tempo'
import type { IdUsuarioDaConta } from './usuarios-da-conta'

/** Fase A: Google. Outlook na fase C. */
export const PROVEDORES_DE_AGENDA = ['google'] as const
export type ProvedorDeAgenda = (typeof PROVEDORES_DE_AGENDA)[number]

/** `expirada`: o provedor recusou o token; o responsável reconecta. */
export const ESTADOS_DA_AGENDA = ['conectada', 'expirada', 'removida'] as const
export type EstadoDaAgenda = (typeof ESTADOS_DA_AGENDA)[number]

/** Um horário livre na agenda de um responsável, com o tamanho pedido. */
export interface HorarioLivre {
  responsavelId: IdUsuarioDaConta
  inicioEm: Instante
  fimEm: Instante
}

export interface PedidoDeHorarios {
  /** Responsáveis a consultar, na ordem de preferência (a roleta decide a ordem). */
  responsaveis: IdUsuarioDaConta[]
  /** Janela "não antes de" / "não depois de". O RF32 usa as próximas 72 horas. */
  de: Instante
  ate: Instante
  duracaoMinutos: number
  /** Quantos horários devolver no máximo (o agente oferece 2 ou 3). */
  maximo: number
}

/** Interface E6 → E2, E5 e E7. A implementação nasce presa a uma conta. */
export interface AgendaDosResponsaveis {
  /** O responsável tem agenda no estado `conectada`. */
  estaConectada(responsavelId: IdUsuarioDaConta): Promise<boolean>
  /**
   * Horários livres reais, em ordem de início. Responsável sem agenda conectada não entra. Só
   * leitura: repetir é seguro.
   */
  horariosLivres(pedido: PedidoDeHorarios): Promise<HorarioLivre[]>
}
