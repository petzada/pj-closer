// Envio de um erro ao Sentry sem o SDK, pela API de envelopes. É o caminho da interface
// (pj-closer-web): o OpenNext não deixa embrulhar o ponto de entrada do Worker com o SDK, e um erro
// por vez basta. Sai só o erro: tipo, mensagem e pilha mascaradas (`mascarar`), a rota sem consulta
// e etiquetas fixas. Nada de usuário, conta, cabeçalho, cookie ou corpo de pedido.
import { mascarar, nomeDoAmbiente } from './opcoes'

export interface DestinoDoSentry {
  /** `https://<host>/api/<projeto>/envelope/` */
  url: string
  chave: string
  dsn: string
}

/** Lê o DSN (`https://<chave>@<host>/<projeto>`). DSN vazio ou estranho: `null` (nada é enviado). */
export function lerDsn(dsn: string | undefined | null): DestinoDoSentry | null {
  const texto = dsn?.trim()
  if (!texto) return null
  try {
    const url = new URL(texto)
    const projeto = url.pathname.replace(/^\/+|\/+$/g, '')
    if (!url.username || !/^\d+$/.test(projeto)) return null
    return {
      url: `${url.protocol}//${url.host}/api/${projeto}/envelope/`,
      chave: url.username,
      dsn: texto,
    }
  } catch {
    return null
  }
}

export interface ErroParaOSentry {
  tipo: string
  mensagem: string
  pilha?: string | null
  /** De onde veio: o servidor da interface ou o navegador de quem usa. */
  origem: 'servidor' | 'navegador'
  /** Rota ou página, sem consulta (ela é tirada de novo aqui). */
  rota?: string | null
  /** Etiquetas fixas e curtas (meio, passo, situação). Nunca dado da pessoa. */
  etiquetas?: Record<string, string>
  /** Agrupamento próprio (quando a mensagem varia, como "respondeu 502"). */
  agrupamento?: string[]
  /**
   * Causas do erro (`cause`), da mais próxima à mais funda: a falha de consulta do drizzle só
   * embrulha o erro do D1, que é o que diz o motivo.
   */
  causas?: CausaDoErro[]
}

export interface CausaDoErro {
  tipo: string
  mensagem: string
}

/** Quantas causas seguem no evento, no máximo. */
export const MAXIMO_DE_CAUSAS = 5

interface Quadro {
  function?: string
  filename?: string
  lineno?: number
  colno?: number
  in_app?: boolean
}

const MAXIMO_DE_QUADROS = 40
// V8: "    at funcao (arquivo:1:2)" ou "    at arquivo:1:2". Firefox e Safari: "funcao@arquivo:1:2".
const LINHA_V8 = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/
const LINHA_GECKO = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/

/** Quadros da pilha, do mais antigo ao mais novo (a ordem que o Sentry espera). */
export function quadrosDaPilha(pilha: string | null | undefined): Quadro[] {
  if (!pilha) return []
  const quadros: Quadro[] = []
  for (const linha of pilha.split('\n')) {
    const casou = LINHA_V8.exec(linha) ?? LINHA_GECKO.exec(linha)
    if (!casou) continue
    const [, funcao, arquivo, linhaNo, coluna] = casou
    const nomeDoArquivo = mascarar(arquivo!)
    quadros.push({
      function: funcao ? mascarar(funcao) : '?',
      filename: nomeDoArquivo,
      lineno: Number(linhaNo),
      colno: Number(coluna),
      in_app: !/node_modules|^(?:chrome|moz|safari)-extension:/.test(nomeDoArquivo),
    })
    if (quadros.length >= MAXIMO_DE_QUADROS) break
  }
  return quadros.reverse()
}

const sanear = (texto: string, corte = 80) => mascarar(texto).slice(0, corte)

// Segmento de caminho que é identificador: UUID, só algarismos ou, sem hífen, 8 caracteres ou mais
// com algum algarismo (id do Better Auth). Slug de página ("vender-sites-para") fica.
const SEGMENTO_COM_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{8,})$/i

/**
 * Rota sem consulta e sem os ids dos segmentos (`/campanhas/<id>` vira `/campanhas/[id]`): o
 * caminho real do navegador ou de uma rota com sessão leva o id da conta, do vendedor ou da
 * campanha, que não vai ao Sentry. De quebra, o mesmo erro em ids diferentes fica num grupo só.
 */
export function rotaSemIds(caminho: string): string {
  return caminho
    .split(/[?#]/)[0]!
    .split('/')
    .map((segmento) => (SEGMENTO_COM_ID.test(segmento) ? '[id]' : segmento))
    .join('/')
}

/** Monta o evento do Sentry (só o erro, mascarado). */
export function eventoDoErro(
  erro: ErroParaOSentry,
  agora: number,
  release?: string | null,
  ambiente?: string | null,
): Record<string, unknown> {
  const quadros = quadrosDaPilha(erro.pilha)
  const etiquetas: Record<string, string> = { worker: 'pj-closer-web', origem: erro.origem }
  for (const [chave, valor] of Object.entries(erro.etiquetas ?? {})) {
    if (/^[a-z_]{1,32}$/.test(chave)) etiquetas[chave] = sanear(valor)
  }
  const rota = erro.rota ? mascarar(rotaSemIds(erro.rota)).slice(0, 200) : null
  if (rota) etiquetas.rota = rota
  return {
    event_id: crypto.randomUUID().replace(/-/g, ''),
    timestamp: agora / 1000,
    // `node`: o Sentry não deduz o IP de quem enviou (com `javascript` ele grava o IP da conexão).
    platform: 'node',
    level: 'error',
    environment: nomeDoAmbiente(ambiente),
    ...(release ? { release } : {}),
    ...(rota ? { transaction: rota } : {}),
    tags: etiquetas,
    ...(erro.agrupamento?.length
      ? { fingerprint: erro.agrupamento.map((parte) => sanear(parte, 200)) }
      : {}),
    exception: {
      // O Sentry lê a cadeia da causa mais funda ao erro lançado, que fica por último.
      values: [
        ...(erro.causas ?? [])
          .slice(0, MAXIMO_DE_CAUSAS)
          .reverse()
          .map((causa) => ({
            type: sanear(causa.tipo || 'Error'),
            value: mascarar(causa.mensagem || '(sem mensagem)'),
          })),
        {
          type: sanear(erro.tipo || 'Error'),
          value: mascarar(erro.mensagem || '(sem mensagem)'),
          ...(quadros.length ? { stacktrace: { frames: quadros } } : {}),
        },
      ],
    },
  }
}

/** Corpo do envelope com um evento. */
export function envelopeDoEvento(destino: DestinoDoSentry, evento: Record<string, unknown>) {
  const cabecalho = {
    event_id: evento.event_id,
    sent_at: new Date().toISOString(),
    dsn: destino.dsn,
  }
  return `${JSON.stringify(cabecalho)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(evento)}\n`
}

/** Tempo máximo esperando o Sentry: o erro não pode segurar a resposta de ninguém. */
export const ESPERA_DO_SENTRY_MS = 3_000

/**
 * Envia um erro. Nunca lança: falha do Sentry (ou sem DSN) só devolve `false`.
 * `buscar` existe para os testes.
 */
export async function enviarErroAoSentry(
  dsn: string | undefined | null,
  erro: ErroParaOSentry,
  opcoes: {
    agora?: number
    release?: string | null
    /** `AMBIENTE` do Worker (`dev`); sem ele, produção. */
    ambiente?: string | null
    buscar?: typeof fetch
  } = {},
): Promise<boolean> {
  const destino = lerDsn(dsn)
  if (!destino) return false
  try {
    const evento = eventoDoErro(erro, opcoes.agora ?? Date.now(), opcoes.release, opcoes.ambiente)
    const resposta = await (opcoes.buscar ?? fetch)(
      `${destino.url}?sentry_key=${encodeURIComponent(destino.chave)}&sentry_version=7`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body: envelopeDoEvento(destino, evento),
        signal: AbortSignal.timeout(ESPERA_DO_SENTRY_MS),
      },
    )
    if (!resposta.ok) console.warn('sentry recusou o erro', { status: resposta.status })
    return resposta.ok
  } catch (falha) {
    console.warn('sentry sem resposta', {
      erro: falha instanceof Error ? falha.name : 'desconhecido',
    })
    return false
  }
}
