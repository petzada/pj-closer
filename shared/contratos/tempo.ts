// Convenções de tempo do PJ Closer.

/** Instante em milissegundos desde 1970 (UTC). É assim que todo horário é gravado no banco. */
export type Instante = number

/**
 * Horário de envio agendado. Sempre significa "não antes de": o agendador roda uma vez por minuto
 * e, medido na prova técnica (T00), o gatilho dispara perto do segundo 56 de cada minuto. Um envio
 * com `naoAntesDe` às 10:00:00 sai no primeiro ciclo depois disso (por volta de 10:00:56). Nenhuma
 * regra pode depender de precisão melhor que um minuto.
 */
export type NaoAntesDe = Instante

export const MINUTO_MS = 60_000
export const HORA_MS = 60 * MINUTO_MS
export const DIA_MS = 24 * HORA_MS
