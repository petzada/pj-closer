// Autenticidade dos avisos (webhooks) da Woovi. Toda requisição traz o cabeçalho
// `x-webhook-signature`: assinatura RSA com SHA-256, em Base64, do corpo bruto, feita com a chave
// privada da Woovi. Confere-se com a chave pública da Woovi (a mesma para todos os avisos).
// https://developers.woovi.com/docs/webhook/seguranca/webhook-signature-validation
// A Woovi pode trocar a chave: além da chave do ambiente, vale qualquer chave da lista que ela
// publica (`chaves-publicas.ts`).
//
// Mesma regra do ceremony (`verifyWebhookSignature`), com a Web Crypto no lugar do `node:crypto`
// (roda igual nos dois Workers). Falha fechada: sem chave, sem cabeçalho ou com qualquer erro de
// leitura, o aviso é recusado.

export const CABECALHO_DA_ASSINATURA = 'x-webhook-signature'

function base64ParaBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binario = atob(base64.replace(/\s+/g, ''))
    const bytes = new Uint8Array(new ArrayBuffer(binario.length))
    for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/**
 * Bytes DER (SPKI) da chave pública. Aceita os três formatos em que ela costuma ser copiada:
 * PEM (com quebras de linha reais ou `\n` escritos), o PEM inteiro em Base64 (como a Woovi publica
 * na documentação e em `GET /api/v1/webhook/public-keys`) ou só o corpo Base64 do SPKI.
 */
export function derDaChavePublica(chave: string): Uint8Array<ArrayBuffer> | null {
  let pem = chave.trim().replace(/\\n/g, '\n')
  if (!pem) return null
  if (!pem.includes('BEGIN')) {
    const bytes = base64ParaBytes(pem)
    if (!bytes) return null
    const decodificado = new TextDecoder().decode(bytes)
    if (decodificado.includes('BEGIN')) pem = decodificado
    else return bytes
  }
  const corpo = pem
    .replace(/-----BEGIN [^-]+-----/, '')
    .replace(/-----END [^-]+-----/, '')
    .replace(/\s+/g, '')
  return corpo ? base64ParaBytes(corpo) : null
}

/** Bytes da assinatura do cabeçalho (Base64), ou `null` se ela não tem esse formato. */
export function bytesDaAssinatura(
  assinatura: string | null | undefined,
): Uint8Array<ArrayBuffer> | null {
  if (!assinatura?.trim()) return null
  const bytes = base64ParaBytes(assinatura.trim())
  return bytes && bytes.length > 0 ? bytes : null
}

const chavesImportadas = new Map<string, Promise<CryptoKey | null>>()

function importarChave(chave: string): Promise<CryptoKey | null> {
  let importada = chavesImportadas.get(chave)
  if (!importada) {
    const der = derDaChavePublica(chave)
    importada = der
      ? crypto.subtle
          .importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
          .catch(() => null)
      : Promise.resolve(null)
    chavesImportadas.set(chave, importada)
  }
  return importada
}

/** `true` só quando a assinatura confere com a chave pública e o corpo bruto recebido. */
export async function avisoAutentico(
  corpoBruto: string,
  assinatura: string | null | undefined,
  chavePublica: string | null | undefined,
): Promise<boolean> {
  if (!chavePublica?.trim()) return false
  const bytes = bytesDaAssinatura(assinatura)
  if (!bytes) return false
  const chave = await importarChave(chavePublica)
  if (!chave) return false
  try {
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      chave,
      bytes,
      new TextEncoder().encode(corpoBruto),
    )
  } catch {
    return false
  }
}
