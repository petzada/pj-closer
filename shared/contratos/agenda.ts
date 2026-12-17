// Agenda dos responsáveis (RF6, RF32, RF33, RF34, RF39). Dono: E6 (Agenda).
//
// Interfaces do E6:
// - E6 → E2, E5 e E7: `AgendaDosResponsaveis` diz se o responsável tem agenda conectada (o
//   onboarding exige ao menos uma, RF6) e quais horários estão livres (o agente oferece 2 ou 3
//   opções em até 72 horas, RF32, RF39). Dublê: `agendaDosResponsaveisDeTeste`.
// - E6 → E5: `MarcadorDeReuniao` marca a reunião escolhida pelo lead. Dublê:
//   `marcadorDeReuniaoDeTeste`.
// - E6 → E2: `ROTA_PARA_CONECTAR_A_AGENDA` começa o OAuth da agenda do responsável.
// Os dublês ficam em `./dubles`.
import type { IdConta } from './conta'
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
  /**
   * Responsáveis a consultar, na ordem de preferência que a roleta devolveu
   * (`Roleta.proximosResponsaveis`, `./desfecho`).
   */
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
   * Horários livres reais. A ORDEM QUE VALE É A DA ROLETA: os horários vêm agrupados por
   * responsável na ordem de `responsaveis` e, dentro de cada um, por início; o corte em `maximo`
   * vem depois, então o primeiro responsável com horário fica com as opções (RF39: sem horário em
   * 72 horas, passa ao próximo). Responsável sem agenda conectada não entra. Só leitura: repetir
   * é seguro.
   */
  horariosLivres(pedido: PedidoDeHorarios): Promise<HorarioLivre[]>
}

export interface PedidoDeReuniao {
  contaId: IdConta
  conversaId: string
  leadId: string
  responsavelId: IdUsuarioDaConta
  /** Um dos horários de `horariosLivres`, escolhido pelo lead. */
  horario: HorarioLivre
}

/**
 * Interface E6 → E5 (RF32). Cria o evento na agenda do responsável (com o Meet e o convite ao
 * lead), grava o desfecho e publica `desfecho.criado`. Idempotente por conversa: com um desfecho
 * aberto na conversa (`desfechos_conversa_aberto_uq`), devolve o mesmo `desfechoId` sem criar outro
 * evento. Horário que deixou de estar livre falha com erro claro, e o agente oferece outros.
 */
export interface MarcadorDeReuniao {
  marcar(pedido: PedidoDeReuniao): Promise<{ desfechoId: string }>
}

/**
 * Rota da interface que começa o OAuth do Google Agenda para o responsável da sessão (E6 → E2).
 * `voltar` (caminho interno, começa com `/`) diz para onde a pessoa volta depois de conectar. O
 * responsável sai sempre da sessão, nunca da URL.
 */
export const ROTA_PARA_CONECTAR_A_AGENDA = '/api/agenda/conectar'

/** Endereço para o botão "Conectar agenda". Recusa `voltar` que não seja caminho interno. */
export function enderecoParaConectarAAgenda(voltar: string): string {
  if (!voltar.startsWith('/') || voltar.startsWith('//')) {
    throw new Error('O retorno da conexão da agenda precisa ser um caminho interno.')
  }
  return `${ROTA_PARA_CONECTAR_A_AGENDA}?voltar=${encodeURIComponent(voltar)}`
}
