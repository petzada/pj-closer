// Avisos (webhooks) da AbacatePay: autenticidade e leitura mínima.
//
// Autenticidade (https://docs.abacatepay.com/pages/notificacoes/seguranca), as duas provas são
// exigidas, em tempo constante, e avaliadas juntas para o tempo não revelar qual falhou:
// 1. o segredo do aviso (`ABACATEPAY_WEBHOOK_SECRET`), definido pelo fundador ao criar o webhook
//    no painel da AbacatePay, chega no cabeçalho `X-Webhook-Secret` ou em `?webhookSecret=`;
// 2. `X-Webhook-Signature` = HMAC-SHA256 do corpo CRU, em base64, com a chave pública da
//    AbacatePay (fixa e publicada na documentação, igual para todas as contas; não é segredo).
// Sem o segredo configurado, nenhum aviso é aceito (falha fechada).
//
// O corpo do aviso NÃO é a fonte da verdade: o motor consulta a cobrança na API antes de aplicar
// qualquer coisa. Daqui sai só o identificador do aviso, o evento e o id da cobrança.

/** Chave pública de assinatura dos avisos, publicada na documentação da AbacatePay. */
export const CHAVE_PUBLICA_DOS_AVISOS =
  't9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9'

const codificador = new TextEncoder()

async function resumo(texto: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', codificador.encode(texto)))
}

/** Compara sem vazar tamanho nem posição da diferença (resume antes de comparar). */
export async function iguaisEmTempoConstante(a: string, b: string): Promise<boolean> {
  const [ra, rb] = await Promise.all([resumo(a), resumo(b)])
  let diferenca = 0
  for (let i = 0; i < ra.length; i++) diferenca |= ra[i]! ^ rb[i]!
  return diferenca === 0
}

export async function hmacBase64(chave: string, corpo: string): Promise<string> {
  const chaveCripto = await crypto.subtle.importKey(
    'raw',
    codificador.encode(chave),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const assinatura = new Uint8Array(
    await crypto.subtle.sign('HMAC', chaveCripto, codificador.encode(corpo)),
  )
  let binario = ''
  for (const byte of assinatura) binario += String.fromCharCode(byte)
  return btoa(binario)
}

export interface ProvaDoAviso {
  /** Corpo exatamente como recebido (`await requisicao.text()`). */
  corpoBruto: string
  /** `X-Webhook-Secret` ou, na falta, `?webhookSecret=`. */
  segredoRecebido: string | null
  /** `X-Webhook-Signature`. */
  assinatura: string | null
  /** `ABACATEPAY_WEBHOOK_SECRET` do ambiente. */
  segredoConfigurado: string | undefined
  /** Só para testes. Em produção é sempre a chave pública da documentação. */
  chaveDaAssinatura?: string
}

export type ResultadoDaConferencia = 'autentico' | 'nao_configurado' | 'invalido'

export async function conferirAviso(prova: ProvaDoAviso): Promise<ResultadoDaConferencia> {
  const segredo = prova.segredoConfigurado?.trim()
  if (!segredo) return 'nao_configurado'
  if (!prova.segredoRecebido || !prova.assinatura) return 'invalido'
  const esperada = await hmacBase64(
    prova.chaveDaAssinatura ?? CHAVE_PUBLICA_DOS_AVISOS,
    prova.corpoBruto,
  )
  const [segredoOk, assinaturaOk] = await Promise.all([
    iguaisEmTempoConstante(prova.segredoRecebido, segredo),
    iguaisEmTempoConstante(prova.assinatura.trim(), esperada),
  ])
  return segredoOk && assinaturaOk ? 'autentico' : 'invalido'
}

/** O que guardamos de um aviso: nada do pagador (o corpo traz nome, e-mail e CPF mascarado). */
export interface AvisoDaAbacatePay {
  /** Identificador do aviso (`log_...`). Repete nas reentregas: é a chave da idempotência. */
  id: string
  /** `transparent.completed`, `transparent.refunded`, `transparent.disputed`, `transparent.lost`... */
  evento: string
  /** `card_...`, quando o aviso é de uma cobrança no cartão. */
  cobrancaId: string | null
  devMode: boolean
  /**
   * A cobrança é de outro sistema da mesma conta da AbacatePay: traz `metadata` preenchida, mas sem
   * a nossa chave. A AbacatePay manda todo evento da conta para todo webhook cadastrado nela.
   * Sem `metadata` (ou vazia) não dá para saber: fica `false` e o motor confere na API.
   */
  deOutroSistema: boolean
}

/** Campo de `metadata` com a nossa chave (o mesmo de `cartao.ts`, repetido para não importar o banco). */
const CAMPO_DA_NOSSA_CHAVE = 'pj_closer_cobranca'

function ehDeOutroSistema(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false
  if (Object.keys(metadata).length === 0) return false
  const chave = (metadata as Record<string, unknown>)[CAMPO_DA_NOSSA_CHAVE]
  return !(
    typeof chave === 'string' &&
    (chave.startsWith('cartao:') || chave.startsWith('adicional:'))
  )
}

/** Lê o mínimo do corpo (já conferido). `null` se o formato não for o esperado. */
export function lerAviso(corpoBruto: string): AvisoDaAbacatePay | null {
  let json: unknown
  try {
    json = JSON.parse(corpoBruto)
  } catch {
    return null
  }
  if (!json || typeof json !== 'object') return null
  const envelope = json as { id?: unknown; event?: unknown; devMode?: unknown; data?: unknown }
  if (typeof envelope.id !== 'string' || !envelope.id) return null
  if (typeof envelope.event !== 'string' || !envelope.event) return null
  const dados = envelope.data as { transparent?: { id?: unknown; metadata?: unknown } } | undefined
  const idDaCobranca = dados?.transparent?.id
  return {
    id: envelope.id.slice(0, 200),
    evento: envelope.event.slice(0, 100),
    cobrancaId:
      typeof idDaCobranca === 'string' && idDaCobranca.startsWith('card_')
        ? idDaCobranca.slice(0, 200)
        : null,
    devMode: envelope.devMode === true,
    deOutroSistema: ehDeOutroSistema(dados?.transparent?.metadata),
  }
}
