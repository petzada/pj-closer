// Erros da interface (pj-closer-web) para o Sentry, pelo servidor e sem o SDK
// (`shared/sentry/envelope.ts`). Sem o segredo SENTRY_DSN nada é enviado. Nunca lança e nunca
// segura a resposta: com o contexto do Worker, o envio segue depois dela (`waitUntil`).
//
// Sai só o erro mascarado, a rota e etiquetas fixas: nem conta, nem usuário, nem corpo de pedido.
import 'server-only'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import {
  enviarErroAoSentry,
  MAXIMO_DE_CAUSAS,
  type CausaDoErro,
  rotaSemIds,
  type ErroParaOSentry,
} from '@shared/sentry/envelope'
import { ambiente } from './ambiente'
import { limitador } from './limite'

/**
 * Teto de envios por erro (tipo e rota) a cada 10 minutos, por isolado: um provedor fora do ar com
 * telas consultando a cada 5 segundos não pode gastar a cota do Sentry inteira.
 */
const teto = limitador(5, 10 * 60_000)

/** Redirecionamento e "não encontrado" do Next são lançados como erro, mas não são falha. */
export function ehControleDoNext(erro: unknown): boolean {
  const digest =
    typeof erro === 'object' && erro !== null && 'digest' in erro
      ? String((erro as { digest: unknown }).digest)
      : ''
  return digest.startsWith('NEXT_')
}

export type ContextoDoErro = Omit<
  ErroParaOSentry,
  'tipo' | 'mensagem' | 'pilha' | 'origem' | 'causas'
> & {
  origem?: ErroParaOSentry['origem']
}

/** Texto de uma causa que não é `Error` (objeto sem protótipo faz `String` lançar). */
function textoDaCausa(causa: unknown): string {
  if (typeof causa === 'string') return causa
  try {
    return String(causa)
  } catch {
    return 'causa sem mensagem'
  }
}

/** Tipo e mensagem de cada `cause` encadeada, da mais próxima à mais funda. */
function causasDoErro(erro: Error): CausaDoErro[] {
  const causas: CausaDoErro[] = []
  const vistas = new Set<unknown>([erro])
  let causa: unknown = erro.cause
  while (causa != null && !vistas.has(causa) && causas.length < MAXIMO_DE_CAUSAS) {
    vistas.add(causa)
    if (causa instanceof Error) {
      causas.push({ tipo: causa.name || 'Error', mensagem: causa.message })
      causa = causa.cause
    } else {
      causas.push({ tipo: 'Error', mensagem: textoDaCausa(causa) })
      break
    }
  }
  return causas
}

/** Tipo, mensagem, pilha e causas de qualquer coisa lançada. */
export function partesDoErro(
  erro: unknown,
): Pick<ErroParaOSentry, 'tipo' | 'mensagem' | 'pilha' | 'causas'> {
  if (erro instanceof Error) {
    const causas = causasDoErro(erro)
    return {
      tipo: erro.name || 'Error',
      mensagem: erro.message,
      pilha: erro.stack ?? null,
      ...(causas.length ? { causas } : {}),
    }
  }
  return { tipo: 'Error', mensagem: typeof erro === 'string' ? erro : 'erro sem mensagem' }
}

/** Envia ao Sentry um erro já separado em partes (o do navegador chega assim). */
export async function relatarAoSentry(erro: ErroParaOSentry): Promise<void> {
  let dsn: string | undefined
  let release: string | null = null
  let nomeDoAmbiente: string | undefined
  try {
    const env = ambiente() as {
      SENTRY_DSN?: string
      AMBIENTE?: string
      CF_VERSION_METADATA?: { id?: string }
    }
    dsn = env.SENTRY_DSN
    nomeDoAmbiente = env.AMBIENTE
    release = env.CF_VERSION_METADATA?.id ?? null
  } catch {
    return
  }
  if (!dsn?.trim()) return
  const chave = `${erro.origem}:${erro.tipo}:${erro.rota ?? ''}:${(erro.agrupamento ?? []).join('|') || erro.mensagem.slice(0, 120)}`
  if (!teto.permitir(chave)) return
  const envio = enviarErroAoSentry(dsn, erro, { release, ambiente: nomeDoAmbiente })
  try {
    getCloudflareContext().ctx.waitUntil(envio)
  } catch {
    await envio
  }
}

/**
 * Marca do erro já relatado. A rota com sessão (`comConta` e irmãs) relata e lança de novo, e o
 * Next entrega o mesmo erro ao `onRequestError` (`src/instrumentation.ts`): sem a marca, ele iria
 * duas vezes. É um símbolo global, e não um conjunto deste módulo, porque o `instrumentation` é
 * compilado à parte e pode ter a própria cópia deste arquivo.
 */
const RELATADO = Symbol.for('pj-closer.erro-relatado')

export function jaRelatado(erro: unknown): boolean {
  return typeof erro === 'object' && erro !== null && RELATADO in erro
}

function marcarRelatado(erro: unknown): void {
  if (typeof erro !== 'object' || erro === null) return
  try {
    Object.defineProperty(erro, RELATADO, { value: true, enumerable: false })
  } catch {
    // Objeto congelado: no pior caso, o erro sai duas vezes.
  }
}

/** Relata um erro do servidor (uma vez por erro). Nunca lança. */
export async function relatarErro(erro: unknown, contexto: ContextoDoErro = {}): Promise<void> {
  if (ehControleDoNext(erro) || jaRelatado(erro)) return
  marcarRelatado(erro)
  try {
    await relatarAoSentry({ ...partesDoErro(erro), origem: 'servidor', ...contexto })
  } catch {
    // O relato nunca derruba quem chamou.
  }
}

/** O que o Next entrega ao `onRequestError` (`src/instrumentation.ts`), só o que é usado aqui. */
export interface ContextoDoPedidoDoNext {
  /** Rota com os segmentos (`/c/[id]`), sem os valores: nenhum id da pessoa vai ao Sentry. */
  routePath?: string
  /** `render`, `route`, `action` ou `proxy`. */
  routeType?: string
  /** `react-server-components`, `server-rendering` e outros. */
  renderSource?: string
}

/**
 * Erro de qualquer pedido ao servidor da interface, entregue pelo Next (`onRequestError`): tela
 * (componente de servidor), ação de servidor e rota de API sem guarda. O que a rota com sessão já
 * relatou não sai de novo. Nunca lança.
 */
export async function relatarErroDoPedido(
  erro: unknown,
  pedido: { path?: string },
  contexto: ContextoDoPedidoDoNext = {},
): Promise<void> {
  const rota = contexto.routePath || pedido.path?.split('?')[0] || null
  const etiquetas: Record<string, string> = {}
  if (contexto.routeType) etiquetas.tipo_de_rota = contexto.routeType
  if (contexto.renderSource) etiquetas.renderizacao = contexto.renderSource
  await relatarErro(erro, { rota, etiquetas })
}

/** Respostas 5xx cuja exceção a rota já relatou (`relatarFalhaDaRota`): não saem de novo. */
const respostasRelatadas = new WeakSet<Response>()

/**
 * Rota que pega a própria exceção e devolve uma resposta pronta para a tela (500 com `{ erro }`):
 * relata a exceção, com as causas (o erro do D1 por trás de um `Failed query`), e marca a resposta
 * para ela não sair de novo como `RespostaDeErro`, que só teria o status e o texto da tela
 *. Devolve a própria resposta. Nunca lança.
 */
export async function relatarFalhaDaRota(
  requisicao: Request,
  falha: unknown,
  resposta: Response,
): Promise<Response> {
  respostasRelatadas.add(resposta)
  let rota: string | null = null
  try {
    rota = rotaSemIds(new URL(requisicao.url).pathname)
  } catch {
    // Endereço inválido: vai sem a rota.
  }
  await relatarErro(falha, { rota, etiquetas: { status: String(resposta.status) } })
  return resposta
}

/**
 * Relata uma resposta 5xx de rota (provedor fora, configuração faltando). A mensagem leva o `erro`
 * que a rota devolveu à tela (texto nosso, sem dado da pessoa). Agrupa por rota e status.
 */
export async function relatarResposta(requisicao: Request, resposta: Response): Promise<void> {
  if (resposta.status < 500 || respostasRelatadas.has(resposta)) return
  try {
    const rota = rotaSemIds(new URL(requisicao.url).pathname)
    let detalhe = ''
    try {
      const corpo = (await resposta.clone().json()) as { erro?: unknown }
      if (typeof corpo.erro === 'string') detalhe = `: ${corpo.erro}`
    } catch {
      // Corpo que não é JSON: fica só o status.
    }
    const erro = new Error(`${requisicao.method} ${rota} respondeu ${resposta.status}${detalhe}`)
    erro.name = 'RespostaDeErro'
    // Sem pilha: ela apontaria para cá, e não para onde a rota falhou.
    erro.stack = undefined
    await relatarErro(erro, {
      rota,
      etiquetas: { status: String(resposta.status) },
      agrupamento: ['resposta', requisicao.method, rota, String(resposta.status)],
    })
  } catch {
    // Nunca derruba a resposta.
  }
}
