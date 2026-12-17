// Convite de responsável (RF3, E1.3): o token do link, o prazo, o e-mail do convite e a leitura do
// que o gestor e o convidado digitam. Regras puras, sem banco. O token em claro só existe no link
// e no e-mail; o banco guarda o hash (SHA-256).
import type { IdConta } from '../contratos/conta'
import { DIA_MS, type Instante } from '../contratos/tempo'
import { normalizarCelular } from '../regras/telefone'

/** O convite vale por 7 dias desde o envio (ou o último reenvio). */
export const PRAZO_DO_CONVITE_MS = 7 * DIA_MS

/** Caminho do link do convite. A conta vai no link: o aceite só lê a conta de quem convidou. */
export const PREFIXO_DO_CONVITE = '/convite'

/** O link aberto pelo convidado: `/convite/<conta>/<token>`. */
export const CAMINHO_DO_CONVITE = /^\/convite\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_-]{43}$/

function base64Url(bytes: Uint8Array): string {
  let texto = ''
  for (const byte of bytes) texto += String.fromCharCode(byte)
  return btoa(texto).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Hash (SHA-256, hexadecimal) do token do link: é o que fica no banco. */
export async function hashDoToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Um token novo (32 bytes aleatórios, 43 caracteres) e o hash dele. */
export async function novoToken(): Promise<{ token: string; hash: string }> {
  const token = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  return { token, hash: await hashDoToken(token) }
}

/** O convite passou do prazo. Sem data de envio, vale como vencido. */
export function conviteVencido(convidadoEm: Instante | null, agora: Instante): boolean {
  return convidadoEm === null || agora - convidadoEm >= PRAZO_DO_CONVITE_MS
}

/** Endereço completo do convite. */
export function linkDoConvite(siteUrl: string, contaId: IdConta, token: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${PREFIXO_DO_CONVITE}/${encodeURIComponent(contaId)}/${token}`
}

/** O erro do campo de e-mail do convite (`equipe.html`, quadro 05). */
export const MENSAGEM_DO_EMAIL_INCOMPLETO = 'Esse e-mail está incompleto.'

/** O e-mail digitado pelo gestor, em minúsculas, ou `null` se estiver incompleto. */
export function lerEmailDoConvite(texto: string | null | undefined): string | null {
  if (typeof texto !== 'string') return null
  const email = texto.trim().toLowerCase()
  if (email.length > 254) return null
  return /^[^\s@]+@[^\s@]+\.[a-z0-9-]{2,}$/.test(email) ? email : null
}

/** O erro do campo de WhatsApp do responsável (`equipe.html`, quadro 09). */
export const MENSAGEM_DO_WHATSAPP_INVALIDO =
  'Esse número está incompleto. Digite o DDD e os 9 dígitos do celular.'

/** O WhatsApp do responsável, só dígitos com DDI (celular do Brasil), ou `null`. */
export function lerWhatsappDoResponsavel(texto: string | null | undefined): string | null {
  if (typeof texto !== 'string') return null
  return normalizarCelular(texto)
}
