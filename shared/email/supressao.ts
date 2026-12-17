// Supressão automática de destinatário com devolução repetida (issue #165, follow-up do #117).
//
// Em #117 os DSNs eram falhas temporárias repetidas (caixa do Gmail cheia, `452 4.2.2`), que a
// MillionSend não suprime sozinha: cada novo lembrete para o mesmo endereço gerava outra devolução
// na caixa do suporte. Agora o resultado de cada entrega chega pelo aviso (webhook) da MillionSend,
// fica gravado no próprio e-mail (`emails.entrega`) e as últimas entregas da conta decidem:
//
// Critério (conservador):
// - a conta já marcou um e-mail nosso como spam (qualquer vez): suprime de vez;
// - a última entrega foi uma devolução definitiva (o endereço não existe): suprime;
// - as 2 últimas entregas, ambas nos últimos 30 dias, foram devoluções temporárias (o provedor
//   desistiu depois de tentar por horas): suprime. Uma entrega no meio zera a contagem.
// Suprimido, o destinatário deixa de receber os e-mails de marketing e os lembretes
// (`TIPOS_DE_EMAIL_SUPRIMIVEIS`); os pendentes são descartados na hora de sair. Os transacionais
// continuam (e podem seguir devolvendo, porque precisam ser tentados): uma entrega deles tira a
// supressão por devolução. Passados 30 dias da última devolução temporária, sai um e-mail de
// marketing de novo; se voltar, mais um, então são no máximo 2 devoluções de marketing por mês
// para uma caixa que continua cheia. A supressão é da conta (o endereço do login), não do
// endereço: quem troca o e-mail do login segue suprimido até a primeira entrega no novo.
//
// Só contamos o desfecho (`email.bounced`), não o `email.delivery_delayed`: o atraso vem antes de
// cada devolução e de muitas entregas, e a devolução é o que chega como DSN. O `email.failed` é
// recusa do nosso lado (domínio, conteúdo), não do destinatário, e não entra.
//
// Nada aqui guarda ou registra o endereço: o aviso traz o id do e-mail no provedor, e a conta sai
// da fila de e-mails.
import type { EntregaDoEmail } from '../contratos/email'
import { DIA_MS, type Instante } from '../contratos/tempo'

/** Devoluções temporárias seguidas que suprimem. */
export const DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR = 2
/** As devoluções temporárias só contam se forem mais novas que isto. */
export const JANELA_DAS_DEVOLUCOES_TEMPORARIAS_MS = 30 * DIA_MS

/**
 * Eventos assinados no webhook da MillionSend: os de entrega (supressão) e os de abertura e clique
 * (só medição, `interacaoDoAviso`). O `email.prefetched` (robôs) fica de fora.
 */
export const EVENTOS_DO_WEBHOOK = [
  'email.delivered',
  'email.bounced',
  'email.complained',
  'email.opened',
  'email.clicked',
] as const

export interface EntregaGravada {
  entrega: EntregaDoEmail
  entregaEm: Instante
}

/**
 * O destinatário da conta está suprimido? `ultimas`: as entregas gravadas da conta, da mais nova
 * para a mais velha (bastam `DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR`). Devolve o motivo, ou `null`.
 */
export function motivoDaSupressao(
  ultimas: readonly EntregaGravada[],
  agora: Instante,
  /** A conta já marcou algum e-mail nosso como spam (em qualquer tempo). */
  reclamou = false,
): string | null {
  if (reclamou) return 'marcado como spam'
  const [ultima] = ultimas
  if (!ultima) return null
  if (ultima.entrega === 'devolvido_definitivo') return 'devolução definitiva'
  if (ultima.entrega === 'reclamacao') return 'marcado como spam'
  const seguidas = ultimas.slice(0, DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR)
  const todasTemporarias =
    seguidas.length === DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR &&
    seguidas.every(
      (e) =>
        e.entrega === 'devolvido_temporario' &&
        e.entregaEm >= agora - JANELA_DAS_DEVOLUCOES_TEMPORARIAS_MS,
    )
  return todasTemporarias
    ? `${DEVOLUCOES_TEMPORARIAS_PARA_SUPRIMIR} devoluções temporárias seguidas`
    : null
}

// ---------------------------------------------------------------------------------------------
// Aviso (webhook) da MillionSend
// ---------------------------------------------------------------------------------------------

export interface EntregaDoAviso {
  /** Id do e-mail na MillionSend (o mesmo que o envio devolveu). */
  emailId: string
  entrega: EntregaDoEmail
  /** Horário do fato no provedor; `null` se não veio legível. */
  em: Instante | null
}

function registro(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === 'object' ? (valor as Record<string, unknown>) : {}
}

function instante(valor: unknown): Instante | null {
  if (typeof valor !== 'string') return null
  const lido = Date.parse(valor)
  return Number.isFinite(lido) ? lido : null
}

/** Horário em texto ISO ou em número (segundos ou milissegundos desde 1970). */
function instanteFlexivel(valor: unknown): Instante | null {
  if (typeof valor === 'number' && Number.isFinite(valor) && valor > 0) {
    return valor < 1e12 ? Math.round(valor * 1000) : Math.round(valor)
  }
  return instante(valor)
}

/**
 * Lê do corpo do aviso só o que a supressão usa (nunca o endereço). `null` para os eventos que não
 * contam ou sem o id do e-mail.
 */
export function entregaDoAviso(corpo: unknown): EntregaDoAviso | null {
  const aviso = registro(corpo)
  const dados = registro(aviso.data)
  const emailId = dados.email_id
  if (typeof emailId !== 'string' || !emailId) return null
  let entrega: EntregaDoEmail
  switch (aviso.type) {
    case 'email.delivered':
      entrega = 'entregue'
      break
    case 'email.bounced':
      // `Permanent`: o endereço não recebe; `Transient`/`Undetermined`: o provedor desistiu.
      entrega =
        registro(dados.bounce).type === 'Permanent'
          ? 'devolvido_definitivo'
          : 'devolvido_temporario'
      break
    case 'email.complained':
      entrega = 'reclamacao'
      break
    default:
      return null
  }
  return { emailId, entrega, em: instante(aviso.created_at) ?? instante(dados.created_at) }
}

export interface InteracaoDoAviso {
  /** Id do e-mail na MillionSend (o mesmo que o envio devolveu). */
  emailId: string
  interacao: 'abertura' | 'clique'
  /** Horário da abertura ou do clique no provedor; `null` se não veio legível. */
  em: Instante | null
}

/**
 * Lê do aviso de abertura (`email.opened`) ou de clique (`email.clicked`) só o id do e-mail e o
 * horário: nunca o IP, o navegador nem o link clicado. `null` para os demais eventos (inclusive o
 * `email.prefetched`, de robôs) e sem o id do e-mail.
 */
export function interacaoDoAviso(corpo: unknown): InteracaoDoAviso | null {
  const aviso = registro(corpo)
  const dados = registro(aviso.data)
  const emailId = dados.email_id
  if (typeof emailId !== 'string' || !emailId) return null
  let interacao: InteracaoDoAviso['interacao']
  let detalhe: Record<string, unknown>
  switch (aviso.type) {
    case 'email.opened':
      interacao = 'abertura'
      detalhe = registro(dados.open)
      break
    case 'email.clicked':
      interacao = 'clique'
      detalhe = registro(dados.click)
      break
    default:
      return null
  }
  // `data.created_at` é a criação do e-mail, não a abertura: não serve aqui.
  const em = instanteFlexivel(detalhe.timestamp) ?? instante(aviso.created_at)
  return { emailId, interacao, em }
}

/** Diferença de relógio aceita no `webhook-timestamp` (o padrão do Standard Webhooks). */
export const TOLERANCIA_DO_AVISO_MS = 5 * 60_000

const codificador = new TextEncoder()

function base64(bytes: ArrayBuffer): string {
  let binario = ''
  for (const b of new Uint8Array(bytes)) binario += String.fromCharCode(b)
  return btoa(binario)
}

function deBase64(texto: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binario = atob(texto)
    return Uint8Array.from(binario, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function hmac(chave: Uint8Array<ArrayBuffer>, mensagem: string): Promise<ArrayBuffer> {
  const importada = await crypto.subtle.importKey(
    'raw',
    chave,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', importada, codificador.encode(mensagem))
}

function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diferenca = 0
  for (let i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diferenca === 0
}

/**
 * Segredo de assinatura do webhook (`whsec_` + base64 de 32 bytes), derivado do `EMAIL_WEBHOOK_SECRET`
 * do motor: o motor cadastra o webhook na MillionSend com ele e confere as assinaturas, sem um
 * segredo novo para guardar.
 */
export async function segredoDoWebhook(webhookSecret: string): Promise<string> {
  const derivado = await hmac(codificador.encode(webhookSecret), 'pj-closer:webhook:millionsend')
  return `whsec_${base64(derivado)}`
}

/**
 * Segredo do CAMINHO do webhook da MillionSend (`/avisos/millionsend/<este>`), também derivado do
 * `EMAIL_WEBHOOK_SECRET`, mas diferente dele e do de assinatura: a MillionSend mostra a URL inteira no
 * painel e na API, e o `EMAIL_WEBHOOK_SECRET` não pode sair daqui.
 * Quem vê a URL não consegue chegar nem ao `EMAIL_WEBHOOK_SECRET` nem ao segredo da assinatura.
 */
export async function segredoDoCaminhoDaMillionSend(webhookSecret: string): Promise<string> {
  const derivado = await hmac(codificador.encode(webhookSecret), 'pj-closer:caminho:millionsend')
  return [...new Uint8Array(derivado)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface CabecalhosDoAviso {
  id: string | null
  timestamp: string | null
  assinatura: string | null
}

/** Os cabeçalhos do Standard Webhooks (a MillionSend manda os mesmos também como `svix-*`). */
export function cabecalhosDoAviso(cabecalhos: Headers): CabecalhosDoAviso {
  return {
    id: cabecalhos.get('webhook-id') ?? cabecalhos.get('svix-id'),
    timestamp: cabecalhos.get('webhook-timestamp') ?? cabecalhos.get('svix-timestamp'),
    assinatura: cabecalhos.get('webhook-signature') ?? cabecalhos.get('svix-signature'),
  }
}

/**
 * Confere a assinatura do aviso (Standard Webhooks): HMAC-SHA256 de `id.timestamp.corpo` com o
 * segredo, sobre o corpo cru. Horário fora da tolerância não vale (aviso velho repetido). Na troca
 * de segredo vêm duas assinaturas separadas por espaço: basta uma conferir.
 */
export async function assinaturaDoAvisoConfere(
  segredo: string,
  cabecalhos: CabecalhosDoAviso,
  corpo: string,
  agora: Instante,
): Promise<boolean> {
  const { id, timestamp, assinatura } = cabecalhos
  if (!id || !timestamp || !assinatura) return false
  const segundos = Number(timestamp)
  if (!Number.isFinite(segundos) || Math.abs(agora - segundos * 1000) > TOLERANCIA_DO_AVISO_MS)
    return false
  const chave = deBase64(segredo.replace(/^whsec_/, ''))
  if (!chave || chave.length === 0) return false
  const esperada = base64(await hmac(chave, `${id}.${timestamp}.${corpo}`))
  return assinatura
    .split(' ')
    .map((parte) => parte.split(','))
    .some(
      ([versao, valor]) => versao === 'v1' && typeof valor === 'string' && iguais(valor, esperada),
    )
}
