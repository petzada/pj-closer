// Cifragem do que a fase A guarda cifrado no banco (seção 8 do PRD: tokens nunca em claro nem em
// log): o token da agenda do responsável (`agendas_conectadas`, E6) e o segredo do webhook da conta
// (`webhooks`, E8). Roda igual nos dois Workers (Web Crypto).
//
// - Chave mestra: segredo `CHAVE_DE_CIFRAGEM`, 32 bytes aleatórios em base64 (gere com
//   `openssl rand -base64 32`).
// - Subchave por uso: HKDF-SHA-256 da chave mestra, com o rótulo do uso (`pj-closer:agenda`,
//   `pj-closer:webhook`) no `info`. Um texto cifrado para um uso não abre no outro.
// - Texto cifrado: `v1:<iv>:<cifrado>`, os dois em base64; AES-256-GCM com IV de 12 bytes
//   aleatório a cada cifragem. A versão deixa trocar o formato depois sem perder o que já existe.
//
// Trocar a chave mestra invalida tudo o que já está cifrado (as agendas precisam reconectar e os
// webhooks recebem segredo novo).

export const USOS_DA_CIFRAGEM = ['agenda', 'webhook'] as const
export type UsoDaCifragem = (typeof USOS_DA_CIFRAGEM)[number]

const VERSAO = 'v1'
const BYTES_DA_CHAVE = 32
const BYTES_DO_IV = 12

function deBase64(valor: string): Uint8Array<ArrayBuffer> {
  const binario = atob(valor)
  const bytes = new Uint8Array(binario.length)
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i)
  return bytes
}

function paraBase64(bytes: Uint8Array): string {
  let binario = ''
  for (const byte of bytes) binario += String.fromCharCode(byte)
  return btoa(binario)
}

/** Subchave AES-GCM do uso, derivada da chave mestra (base64 de 32 bytes) por HKDF-SHA-256. */
export async function subchaveDeCifragem(
  chaveMestra: string | undefined,
  uso: UsoDaCifragem,
): Promise<CryptoKey> {
  if (!chaveMestra) throw new Error('CHAVE_DE_CIFRAGEM não configurada.')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = deBase64(chaveMestra)
  } catch {
    throw new Error('CHAVE_DE_CIFRAGEM precisa estar em base64.')
  }
  if (bytes.length !== BYTES_DA_CHAVE) {
    throw new Error(`CHAVE_DE_CIFRAGEM precisa ter ${BYTES_DA_CHAVE} bytes.`)
  }
  const mestra = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: new TextEncoder().encode(`pj-closer:${uso}`),
    },
    mestra,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Cifra `texto` para o uso: devolve `v1:<iv>:<cifrado>`. */
export async function cifrar(
  texto: string,
  chaveMestra: string | undefined,
  uso: UsoDaCifragem,
): Promise<string> {
  const chave = await subchaveDeCifragem(chaveMestra, uso)
  const iv = crypto.getRandomValues(new Uint8Array(BYTES_DO_IV))
  const cifrado = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    chave,
    new TextEncoder().encode(texto),
  )
  return `${VERSAO}:${paraBase64(iv)}:${paraBase64(new Uint8Array(cifrado))}`
}

/** Decifra um texto de `cifrar` do mesmo uso. Falha com versão, uso ou chave diferentes. */
export async function decifrar(
  cifrado: string,
  chaveMestra: string | undefined,
  uso: UsoDaCifragem,
): Promise<string> {
  const partes = cifrado.split(':')
  if (partes.length !== 3 || partes[0] !== VERSAO) {
    throw new Error('Texto cifrado em formato desconhecido.')
  }
  const chave = await subchaveDeCifragem(chaveMestra, uso)
  try {
    const claro = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deBase64(partes[1]) },
      chave,
      deBase64(partes[2]),
    )
    return new TextDecoder().decode(claro)
  } catch {
    throw new Error('Não foi possível decifrar: chave ou uso diferentes, ou texto alterado.')
  }
}
