// Queda comum ou banimento? Função pura: decide pelo motivo que o provedor mandou na queda.
//
// O WhatsMiau manda o código do WhatsApp Web no início do motivo (`"401: sessão encerrada..."`,
// ver `shared/whatsapp/avisos.ts`). O que se sabe desses códigos:
// - 403: o WhatsApp negou o acesso ao número. É banimento.
// - 401: a sessão foi encerrada. Acontece quando o usuário desconecta o aparelho (queda comum) e
//   também quando o número é bloqueado. Uma vez é queda comum; repetido na mesma conexão em
//   `JANELA_DO_401_PERSISTENTE_MS` (reconectou e caiu de novo do mesmo jeito), é banimento.
// - Sem código: banimento só se o texto disser (banido, suspenso).
// - Todo o resto (408, 428, 440, 500, 503, 515...) é queda comum: o provedor reconecta ou o
//   usuário lê o QR code de novo.
import { HORA_MS } from '../../../shared/contratos/tempo'

/** Dois 401 na mesma conexão dentro deste prazo contam como banimento. */
export const JANELA_DO_401_PERSISTENTE_MS = 24 * HORA_MS

export type TipoDeQueda = 'queda' | 'banimento'

/** Código numérico no início do motivo (`"401: ..."`), ou `null`. */
export function codigoDaQueda(motivo: string | null | undefined): number | null {
  const achado = /^\s*(\d{3})\b/.exec(motivo ?? '')
  return achado ? Number(achado[1]) : null
}

const TEXTO_DE_BANIMENTO = /\b(banid[oa]|banimento|banned|ban|suspens[oa]|suspended)\b/i

/**
 * Classifica a queda. `quedasAnteriores401` = quantas outras quedas com 401 ou 403 a mesma conexão
 * teve na janela de `JANELA_DO_401_PERSISTENTE_MS` (sem contar esta).
 */
export function classificarQueda(
  motivo: string | null | undefined,
  quedasAnteriores401: number,
): TipoDeQueda {
  const codigo = codigoDaQueda(motivo)
  if (codigo === 403) return 'banimento'
  if (codigo === 401) return quedasAnteriores401 > 0 ? 'banimento' : 'queda'
  if (codigo === null && TEXTO_DE_BANIMENTO.test(motivo ?? '')) return 'banimento'
  return 'queda'
}
