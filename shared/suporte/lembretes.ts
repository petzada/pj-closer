// Quando avisar o fundador de uma conversa de suporte que espera por ele (decisão do fundador,
// 08/12/2026, `docs/prd.md`, tema 10, item 1). Regras puras: o motor lê a
// espera da conversa (`esperandoFundadorDesde`, `avisosAoFundadorNaEspera`,
// `ultimoAvisoAoFundadorEm`) e pergunta aqui se já passou da hora do próximo aviso.
//
// - O primeiro aviso da espera sai na hora, a qualquer hora.
// - Os lembretes saem 30 min e 2 h depois do começo da espera e daí a cada 4 h depois do último
//   aviso, só no horário comercial (segunda a sexta, 9h às 18h de Brasília). Fora dele, esperam a
//   abertura. As contas são feitas sobre o último aviso, para um aviso de mensagem nova no meio
//   (que também conta) não antecipar nem dobrar o lembrete.
// - Espera que começou depois de o fundador já ter respondido na conversa (o cliente mandou "valeu,
//   obrigado" e a espera recomeçou): o aviso da mensagem nova sai, mais no máximo os lembretes de
//   30 min e 2 h, e acabou. A conversa volta a poder encerrar por inatividade depois de
//   `INATIVIDADE_DEPOIS_DO_FUNDADOR_MS` sem mensagem. O caso que o fundador ainda não respondeu
//   nenhuma vez continua lembrando até a resposta: esse nunca fica mudo.
import {
  HORARIO_COMERCIAL_DO_SUPORTE,
  INTERVALO_DOS_LEMBRETES_MS,
  LEMBRETES_AO_FUNDADOR_MS,
} from '../contratos/suporte'
import { DIA_MS, HORA_MS, type Instante } from '../contratos/tempo'

/**
 * Sem mensagem por este tempo, a conversa cuja espera começou depois de o fundador já ter
 * respondido se encerra por inatividade (a que não espera ninguém usa `INATIVIDADE_DO_SUPORTE_MS`).
 */
export const INATIVIDADE_DEPOIS_DO_FUNDADOR_MS = 72 * HORA_MS

/** Brasília é UTC-3 o ano inteiro (sem horário de verão desde 2019). */
const DESLOCAMENTO_DE_BRASILIA_MS = 3 * HORA_MS

const DIAS_UTEIS: readonly number[] = HORARIO_COMERCIAL_DO_SUPORTE.diasDaSemana

/** `instante` está no horário comercial do suporte. */
export function noHorarioComercial(instante: Instante): boolean {
  const local = new Date(instante - DESLOCAMENTO_DE_BRASILIA_MS)
  const hora = local.getUTCHours()
  return (
    DIAS_UTEIS.includes(local.getUTCDay()) &&
    hora >= HORARIO_COMERCIAL_DO_SUPORTE.inicioHora &&
    hora < HORARIO_COMERCIAL_DO_SUPORTE.fimHora
  )
}

/** `instante`, se ele estiver no horário comercial; senão, a próxima abertura (9h de um dia útil). */
export function proximoHorarioComercial(instante: Instante): Instante {
  if (noHorarioComercial(instante)) return instante
  const local = instante - DESLOCAMENTO_DE_BRASILIA_MS
  const inicioDoDia = Math.floor(local / DIA_MS) * DIA_MS
  const abertura = HORARIO_COMERCIAL_DO_SUPORTE.inicioHora * HORA_MS
  // Antes da abertura de hoje, abre hoje (se for dia útil); senão, no próximo dia útil.
  let dia = local < inicioDoDia + abertura ? inicioDoDia : inicioDoDia + DIA_MS
  while (!DIAS_UTEIS.includes(new Date(dia).getUTCDay())) dia += DIA_MS
  return dia + abertura + DESLOCAMENTO_DE_BRASILIA_MS
}

export interface EsperaDoFundador {
  /** Começo da espera (`esperandoFundadorDesde`). */
  desde: Instante
  /** Avisos já gravados nesta espera, contando o primeiro. */
  avisos: number
  /** Último aviso gravado nesta espera. */
  ultimoAviso: Instante | null
  /**
   * A espera começou depois de o fundador já ter respondido na conversa (nenhum caso esperando a
   * primeira resposta dele): só os lembretes de 30 min e 2 h.
   */
  depoisDaResposta: boolean
}

/**
 * Quando sai o próximo aviso da espera. O primeiro, no começo dela, sem olhar o horário. `null`:
 * não há mais aviso (espera depois da resposta do fundador que já passou do lembrete de 2 h).
 */
export function proximoAvisoDaEspera(espera: EsperaDoFundador): Instante | null {
  if (espera.avisos === 0 || espera.ultimoAviso === null) return espera.desde
  const [primeiro, segundo] = LEMBRETES_AO_FUNDADOR_MS
  const ultimo = espera.ultimoAviso
  if (espera.depoisDaResposta && ultimo >= espera.desde + segundo) return null
  const base =
    ultimo < espera.desde + primeiro
      ? espera.desde + primeiro
      : ultimo < espera.desde + segundo
        ? espera.desde + segundo
        : ultimo + INTERVALO_DOS_LEMBRETES_MS
  return proximoHorarioComercial(base)
}

/** Já passou da hora do próximo aviso desta espera. */
export function avisoDaEsperaVencido(espera: EsperaDoFundador, agora: Instante): boolean {
  const proximo = proximoAvisoDaEspera(espera)
  return proximo !== null && proximo <= agora
}
