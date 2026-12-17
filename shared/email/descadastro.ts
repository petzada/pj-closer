// Link "Não quero mais receber estes e-mails" dos lembretes (progresso da primeira semana e
// lembrete de onboarding): abre sem login e grava o pedido sozinho (`/api/email/descadastro`).
//
// O token leva a conta cifrada e autenticada (AES-GCM): ninguém lê o `contaId` no link e qualquer
// alteração no token faz a conferência falhar. A chave sai do `EMAIL_WEBHOOK_SECRET` (segredo obrigatório
// que os dois Workers já têm: o motor monta o link, a interface confere) por HKDF, com um rótulo
// próprio: a chave do descadastro não serve para mais nada e não revela o segredo. Trocar o
// `EMAIL_WEBHOOK_SECRET` invalida os links já enviados (a página explica e oferece responder o e-mail).
import type { IdConta } from '../contratos/conta'

const ROTULO = 'pj-closer:descadastro-de-email:v1'
const DADOS_ADICIONAIS = new TextEncoder().encode('descadastro')
const TAMANHO_DO_IV = 12
/** Teto do token aceito: o `contaId` tem bem menos que isso. */
const TAMANHO_MAXIMO_DO_TOKEN = 400

function paraBase64Url(bytes: Uint8Array): string {
  let binario = ''
  for (const byte of bytes) binario += String.fromCharCode(byte)
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function deBase64Url(texto: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(texto)) return null
  try {
    const binario = atob(texto.replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(binario, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function chave(segredo: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(segredo),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: new TextEncoder().encode(ROTULO),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** O token da conta para o link de descadastro. Lança sem o segredo. */
export async function tokenDeDescadastro(segredo: string, contaId: IdConta): Promise<string> {
  if (!segredo) throw new Error('Falta o segredo do link de descadastro (EMAIL_WEBHOOK_SECRET).')
  const iv = crypto.getRandomValues(new Uint8Array(TAMANHO_DO_IV))
  const cifrado = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: DADOS_ADICIONAIS },
      await chave(segredo),
      new TextEncoder().encode(contaId),
    ),
  )
  const junto = new Uint8Array(iv.length + cifrado.length)
  junto.set(iv)
  junto.set(cifrado, iv.length)
  return paraBase64Url(junto)
}

/** A conta do token, ou `null` se o token não foi gerado com este segredo (ou foi alterado). */
export async function contaDoTokenDeDescadastro(
  segredo: string,
  token: string,
): Promise<string | null> {
  if (!segredo || !token || token.length > TAMANHO_MAXIMO_DO_TOKEN) return null
  const bytes = deBase64Url(token)
  if (!bytes || bytes.length <= TAMANHO_DO_IV + 16) return null
  try {
    const aberto = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, TAMANHO_DO_IV), additionalData: DADOS_ADICIONAIS },
      await chave(segredo),
      bytes.slice(TAMANHO_DO_IV),
    )
    const contaId = new TextDecoder().decode(aberto)
    return contaId || null
  } catch {
    return null
  }
}

function site(siteUrl: string | null | undefined): string {
  return (siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
}

/**
 * O link completo, ou `null` sem o segredo: aí o rodapé volta a pedir para responder o e-mail. O
 * envio nunca para por causa do link.
 */
export async function linkDeDescadastroDosLembretes(
  segredo: string | null | undefined,
  siteUrl: string | null | undefined,
  contaId: IdConta,
): Promise<string | null> {
  if (!segredo) return null
  const token = await tokenDeDescadastro(segredo, contaId)
  return `${site(siteUrl)}/api/email/descadastro?t=${token}`
}

/** A linha de saída do rodapé dos lembretes. */
export function linhaDeDescadastro(link: string | null): string {
  return link
    ? `Não quero mais receber estes e-mails: ${link}`
    : 'Não quer receber? Responda este e-mail pedindo para parar.'
}
