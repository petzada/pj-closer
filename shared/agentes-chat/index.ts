// agentes.chat: a central do fundador para o suporte ao vivo. O motor fala com o agente
// "Suporte PJ Closer" pelo MCP do agentes.chat (JSON-RPC por HTTP), que fica na VPS do fundador atrás
// de um Cloudflare Tunnel com Cloudflare Access (token de serviço). São dois usos:
// - `enviar`: posta o caso (ou um complemento) na conversa do fundador com o agente;
// - `lerConversa`: lê as mensagens recentes dessa conversa, para achar a resposta do fundador.
//
// Tudo o que volta do agentes.chat é texto escrito por pessoas ou agentes: dado, nunca instrução.
// Quem decide se uma resposta vale é `respostaDoFundador` (regras abaixo).
import type { AmbienteComum } from '../contratos/ambiente'
import {
  ACOES_DO_FUNDADOR,
  type AcaoDoFundador,
  type RespostaDoFundador,
} from '../contratos/suporte'

const LIMITE_MS = 20_000

export class AgentesChatNaoConfigurado extends Error {
  constructor(faltam: string[]) {
    super(`agentes.chat desligado: faltam ${faltam.join(', ')} no motor.`)
    this.name = 'AgentesChatNaoConfigurado'
  }
}

/** Mensagem de uma conversa do agentes.chat. */
export interface MensagemDoAgentesChat {
  id: string
  autor: { tipo: 'pessoa' | 'agente' | 'outro'; nome: string }
  /** App conectado que postou a mensagem em nome da pessoa; ausente se ela digitou no app. */
  via: string | null
  texto: string
  enviadaEm: number
}

export interface EnvioAoAgente {
  /** Id da tarefa no agentes.chat. É também o id da mensagem postada. */
  tarefa: string
  /** Conversa (DM do fundador com o agente) onde a mensagem foi postada. */
  canal: string
}

/** Situação de uma tarefa (o caso ou um complemento) no agentes.chat. */
export interface EstadoDaTarefa {
  /**
   * `done`: o agente terminou (`resposta` traz a última mensagem dele); `waiting_input`: o agente
   * fez uma pergunta pelo card e espera o fundador; os demais são passageiros ou falhas.
   */
  status: 'done' | 'waiting_input' | 'waiting_approval' | 'still_running' | 'failed' | 'outro'
  /** Última mensagem do agente na tarefa (nem sempre é o bloco: ele pode escrever algo depois). */
  resposta: string | null
  /** Id dessa última mensagem na conversa, para saber até onde a tarefa foi. */
  respostaId?: string | null
}

export interface AgentesChat {
  enviar(pedido: { mensagem: string; chave: string }): Promise<EnvioAoAgente>
  /** Situação da tarefa, esperando até `segundos` (1 a 45) por uma mudança. */
  estadoDaTarefa(tarefa: string, segundos?: number): Promise<EstadoDaTarefa>
  /** Mensagens recentes da conversa (até 50), ou as anteriores à mensagem `antesDe`. */
  lerConversa(canal: string, limite?: number, antesDe?: string): Promise<MensagemDoAgentesChat[]>
}

/**
 * Lê a conversa para trás, de 50 em 50, até cobrir `desde` (ms) ou `paginas` páginas. Devolve em
 * ordem de envio, sem repetição.
 */
export async function lerConversaDesde(
  agentesChat: AgentesChat,
  canal: string,
  desde: number,
  paginas = 4,
): Promise<MensagemDoAgentesChat[]> {
  const porId = new Map<string, MensagemDoAgentesChat>()
  let antesDe: string | undefined
  for (let pagina = 0; pagina < paginas; pagina += 1) {
    const lote = await agentesChat.lerConversa(canal, 50, antesDe)
    if (!lote.length) break
    for (const mensagem of lote) porId.set(mensagem.id, mensagem)
    const maisAntiga = lote.reduce((a, b) => (a.enviadaEm <= b.enviadaEm ? a : b))
    if (maisAntiga.enviadaEm <= desde || lote.length < 50) break
    antesDe = maisAntiga.id
  }
  return [...porId.values()].sort((a, b) => a.enviadaEm - b.enviadaEm)
}

export interface ConfiguracaoDoAgentesChat {
  /** Endereço do MCP (`https://agentes-mcp.pjcloser.com/mcp`). */
  url: string
  /** Handle do agente que recebe os casos (`suporte-pj-closer`). */
  agente: string
  /** Token pessoal do MCP, só do PJ Closer. */
  token: string
  /** Token de serviço do Cloudflare Access. */
  acessoId: string
  acessoSegredo: string
  fetch?: typeof fetch
}

class ErroDoAgentesChat extends Error {
  constructor(
    mensagem: string,
    /** Falha de rede ou do servidor (sem resposta, 5xx, 429): tentar de novo depois resolve. */
    readonly passageira = false,
  ) {
    super(mensagem)
    this.name = 'ErroDoAgentesChat'
  }
}

/**
 * A falha é do tipo que passa sozinha (VPS do fundador reiniciando, túnel caído por um instante,
 * 520 da Cloudflare)? Configuração errada, Access recusado e erro do MCP não passam.
 */
export function falhaPassageira(erro: unknown): boolean {
  return erro instanceof ErroDoAgentesChat && erro.passageira
}

/** Lê a resposta JSON-RPC, venha como JSON ou como fluxo de eventos (SSE). */
async function lerJsonRpc(resposta: Response): Promise<Record<string, unknown>> {
  const texto = await resposta.text()
  const tipo = resposta.headers.get('content-type') ?? ''
  const corpo = tipo.includes('text/event-stream')
    ? (texto
        .split('\n')
        .filter((linha) => linha.startsWith('data:'))
        .map((linha) => linha.slice(5).trim())
        .pop() ?? '')
    : texto
  try {
    return JSON.parse(corpo) as Record<string, unknown>
  } catch {
    throw new ErroDoAgentesChat(`agentes.chat respondeu algo que não é JSON (${resposta.status}).`)
  }
}

let sequencia = 0

export function criarAgentesChat(config: ConfiguracaoDoAgentesChat): AgentesChat {
  const pedir = config.fetch ?? fetch

  async function chamar(ferramenta: string, argumentos: Record<string, unknown>) {
    sequencia += 1
    let resposta: Response
    try {
      resposta = await pedir(config.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-06-18',
          Authorization: `Bearer ${config.token}`,
          'CF-Access-Client-Id': config.acessoId,
          'CF-Access-Client-Secret': config.acessoSegredo,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: sequencia,
          method: 'tools/call',
          params: { name: ferramenta, arguments: argumentos },
        }),
        signal: AbortSignal.timeout(LIMITE_MS),
        // O Access responde com redirecionamento para o login quando o token de serviço falha.
        redirect: 'manual',
      })
    } catch {
      throw new ErroDoAgentesChat('agentes.chat sem resposta.', true)
    }
    if (resposta.status >= 300 && resposta.status < 400) {
      throw new ErroDoAgentesChat('Cloudflare Access recusou o token de serviço do agentes.chat.')
    }
    if (!resposta.ok) {
      throw new ErroDoAgentesChat(
        `agentes.chat recusou o pedido (${resposta.status}).`,
        resposta.status >= 500 || resposta.status === 429,
      )
    }
    const rpc = await lerJsonRpc(resposta)
    if (rpc.error) {
      const erro = rpc.error as { message?: unknown }
      throw new ErroDoAgentesChat(
        `agentes.chat: ${String(erro.message ?? 'erro desconhecido').slice(0, 200)}`,
      )
    }
    const resultado = (rpc.result ?? {}) as {
      isError?: boolean
      structuredContent?: Record<string, unknown>
      content?: { type: string; text?: string }[]
    }
    if (resultado.isError) {
      const texto = resultado.content?.find((c) => c.type === 'text')?.text ?? ''
      throw new ErroDoAgentesChat(`agentes.chat: ${texto.slice(0, 200)}`)
    }
    return resultado.structuredContent ?? {}
  }

  return {
    async enviar({ mensagem, chave }) {
      const r = await chamar('send_to_agent', {
        agent: config.agente,
        message: mensagem.slice(0, 8000),
        wait_seconds: 0,
        idempotency_key: chave.slice(0, 64),
      })
      const tarefa = typeof r.task_id === 'string' ? r.task_id : null
      if (!tarefa) throw new ErroDoAgentesChat('agentes.chat não devolveu a tarefa do caso.')
      const canal = (r.channel as { id?: unknown } | undefined)?.id
      // Sem a conversa, a rotina não teria onde procurar a resposta: o caso ficaria preso.
      if (typeof canal !== 'string' || !canal) {
        throw new ErroDoAgentesChat('agentes.chat não devolveu a conversa do caso.')
      }
      return { tarefa, canal }
    },

    async estadoDaTarefa(tarefa, segundos = 1) {
      const r = await chamar('wait_for_reply', {
        task_id: tarefa,
        timeout_seconds: Math.min(45, Math.max(1, Math.round(segundos))),
      })
      const conhecidos = ['done', 'waiting_input', 'waiting_approval', 'still_running', 'failed']
      const status = (
        typeof r.status === 'string' && conhecidos.includes(r.status) ? r.status : 'outro'
      ) as EstadoDaTarefa['status']
      const reply = (r.reply ?? {}) as { untrusted_text?: unknown; id?: unknown }
      return {
        status,
        resposta: typeof reply.untrusted_text === 'string' ? reply.untrusted_text : null,
        respostaId: typeof reply.id === 'string' ? reply.id : null,
      }
    },

    async lerConversa(canal, limite = 50, antesDe) {
      const r = await chamar('read_conversation', {
        channel_id: canal,
        limit: Math.min(limite, 50),
        ...(antesDe ? { before: antesDe } : {}),
      })
      const mensagens = Array.isArray(r.messages) ? r.messages : []
      return mensagens.flatMap((m): MensagemDoAgentesChat[] => {
        const bruta = m as Record<string, unknown>
        const autor = (bruta.author ?? {}) as { kind?: unknown; name?: unknown }
        const enviadaEm = Date.parse(String(bruta.sent_at ?? ''))
        if (typeof bruta.id !== 'string' || Number.isNaN(enviadaEm)) return []
        return [
          {
            id: bruta.id,
            autor: {
              tipo:
                autor.kind === 'person' ? 'pessoa' : autor.kind === 'agent' ? 'agente' : 'outro',
              nome: typeof autor.name === 'string' ? autor.name : '',
            },
            via: typeof bruta.via === 'string' && bruta.via ? bruta.via : null,
            texto:
              typeof bruta.untrusted_text === 'string'
                ? bruta.untrusted_text
                : typeof bruta.text === 'string'
                  ? bruta.text
                  : '',
            enviadaEm,
          },
        ]
      })
    },
  }
}

/** O agentes.chat configurado no Worker. Sem algum dos valores, lança `AgentesChatNaoConfigurado`. */
export function agentesChatDoAmbiente(
  ambiente: Pick<
    AmbienteComum,
    | 'AGENTES_CHAT_URL'
    | 'AGENTES_CHAT_AGENTE'
    | 'AGENTES_CHAT_TOKEN'
    | 'AGENTES_CHAT_ACESSO_ID'
    | 'AGENTES_CHAT_ACESSO_SEGREDO'
  >,
): AgentesChat {
  const valores = {
    AGENTES_CHAT_URL: ambiente.AGENTES_CHAT_URL?.trim(),
    AGENTES_CHAT_AGENTE: ambiente.AGENTES_CHAT_AGENTE?.trim(),
    AGENTES_CHAT_TOKEN: ambiente.AGENTES_CHAT_TOKEN?.trim(),
    AGENTES_CHAT_ACESSO_ID: ambiente.AGENTES_CHAT_ACESSO_ID?.trim(),
    AGENTES_CHAT_ACESSO_SEGREDO: ambiente.AGENTES_CHAT_ACESSO_SEGREDO?.trim(),
  }
  const faltam = Object.entries(valores)
    .filter(([, valor]) => !valor)
    .map(([nome]) => nome)
  if (faltam.length) throw new AgentesChatNaoConfigurado(faltam)
  return criarAgentesChat({
    url: valores.AGENTES_CHAT_URL!,
    agente: valores.AGENTES_CHAT_AGENTE!,
    token: valores.AGENTES_CHAT_TOKEN!,
    acessoId: valores.AGENTES_CHAT_ACESSO_ID!,
    acessoSegredo: valores.AGENTES_CHAT_ACESSO_SEGREDO!,
  })
}

// ---------------------------------------------------------------------------------------------
// Resposta do fundador
// ---------------------------------------------------------------------------------------------

const BLOCO = /```pj-closer\s*([\s\S]*?)```/g

/** Os blocos `pj-closer` de um texto, já validados. Bloco malformado é ignorado. */
export function blocosDoPjCloser(texto: string): RespostaDoFundador[] {
  const blocos: RespostaDoFundador[] = []
  for (const encontrado of texto.matchAll(BLOCO)) {
    let objeto: unknown
    try {
      objeto = JSON.parse(encontrado[1])
    } catch {
      continue
    }
    if (!objeto || typeof objeto !== 'object') continue
    const { caso, acao, instrucao } = objeto as Record<string, unknown>
    if (typeof caso !== 'string' || !caso.trim()) continue
    if (typeof acao !== 'string' || !(ACOES_DO_FUNDADOR as readonly string[]).includes(acao)) {
      continue
    }
    blocos.push({
      caso: caso.trim(),
      acao: acao as AcaoDoFundador,
      instrucao: typeof instrucao === 'string' ? instrucao.trim() : '',
    })
  }
  return blocos
}

/** O código como o fundador costuma escrever: a parte `G-XXXXXX` (sem o `DEV-` do dev). */
function codigoCurto(codigo: string): string {
  const posicao = codigo.lastIndexOf('G-')
  return (posicao >= 0 ? codigo.slice(posicao) : codigo).toUpperCase()
}

/**
 * A resposta do fundador a um caso, se já chegou. Todos os casos dividem a mesma conversa (a DM do
 * fundador com o agente), e o texto do cliente vai dentro dos casos; por isso a resposta só vale
 * com estas três travas, nenhuma delas dependendo do que o agente escreveu:
 *
 * 1. **A palavra é do fundador.** A instrução é o texto que o fundador DIGITOU (mensagem de pessoa
 *    que não foi postada pelo app do PJ Closer), não o do agente. Do bloco `pj-closer` do agente vêm só
 *    o código e a ação (responder, whatsapp, encerrar).
 * 2. **Logo antes do bloco.** Vale o bloco do agente cuja mensagem anterior (uma ou mais seguidas)
 *    é do fundador, depois do caso. Se o PJ Closer postou algo no meio (outro caso, um complemento),
 *    não vale.
 * 3. **O caso certo.** O texto do fundador cita o código (`G-XXXXXX`), ou este é o único caso
 *    aberto nesta conversa (`unico`).
 *
 * `mensagemDoCaso`: id da mensagem do caso no agentes.chat, que dá o `via` do PJ Closer. Sem achá-la
 * na janela lida, toda mensagem com `via` conta como do PJ Closer (só vale o que foi digitado no app).
 */
export function respostaDoFundador(
  mensagens: MensagemDoAgentesChat[],
  caso: { codigo: string; mensagemDoCaso: string | null; casoEnviadoEm: number },
  opcoes: { unico: boolean },
): RespostaDoFundador | null {
  const emOrdem = [...mensagens].sort((a, b) => a.enviadaEm - b.enviadaEm)
  const doCaso = emOrdem.find((m) => m.id === caso.mensagemDoCaso)
  const viaDoPjCloser = doCaso?.via ?? null
  const inicio = doCaso?.enviadaEm ?? caso.casoEnviadoEm
  const doFundador = (m: MensagemDoAgentesChat) =>
    m.autor.tipo === 'pessoa' &&
    m.id !== doCaso?.id &&
    (m.via === null || (viaDoPjCloser !== null && m.via !== viaDoPjCloser))
  const curto = codigoCurto(caso.codigo)

  let resposta: RespostaDoFundador | null = null
  emOrdem.forEach((mensagem, i) => {
    if (mensagem.enviadaEm <= inicio || mensagem.autor.tipo !== 'agente') return
    const bloco = blocosDoPjCloser(mensagem.texto)
      .filter((b) => codigoCurto(b.caso) === curto)
      .pop()
    if (!bloco) return
    const falas: string[] = []
    for (let j = i - 1; j >= 0; j -= 1) {
      const anterior = emOrdem[j]
      if (anterior.enviadaEm <= inicio || !doFundador(anterior)) break
      falas.unshift(anterior.texto.trim())
    }
    if (!falas.length) return
    const texto = falas.join('\n')
    if (!opcoes.unico && !texto.toUpperCase().includes(curto)) return
    const semCodigo = texto.replace(new RegExp(`(DEV-)?${curto}[:,.\\s-]*`, 'gi'), '').trim()
    resposta = { caso: caso.codigo, acao: bloco.acao, instrucao: semCodigo || texto }
  })
  return resposta
}

/**
 * A resposta dada pelo card de pergunta do agentes.chat. O card não vira mensagem na conversa: a
 * resposta do fundador volta ao agente, que retoma a tarefa e escreve o bloco `pj-closer`. Às vezes
 * ele escreve mais alguma coisa depois ("Enviado ao PJ Closer."), então o bloco é procurado entre as
 * mensagens do agente desde que a tarefa foi vista esperando o fundador até a última mensagem da
 * tarefa, e não só na última.
 *
 * Vale só se o motor viu a tarefa esperando o fundador (`perguntadaEm`): é o que prova que uma
 * pessoa respondeu. A janela para no primeiro post do PJ Closer depois disso (outro caso ou um
 * complemento), para um bloco de outra tarefa não entrar. Um bloco numa tarefa que terminou sem
 * passar pelo card volta como `semConfirmacao`, para pedir ao fundador que confirme digitando.
 */
export function respostaPelaTarefa(
  estado: EstadoDaTarefa,
  caso: {
    codigo: string
    perguntadaEm: number | null
    /** Id da mensagem do caso, que dá o `via` do PJ Closer. */
    mensagemDoCaso?: string | null
  },
  mensagens: MensagemDoAgentesChat[] = [],
): { resposta: RespostaDoFundador } | { semConfirmacao: true } | null {
  if (estado.status !== 'done') return null
  const curto = codigoCurto(caso.codigo)
  const doCaso = (texto: string | null) =>
    blocosDoPjCloser(texto ?? '')
      .filter((b) => codigoCurto(b.caso) === curto)
      .pop()

  if (caso.perguntadaEm === null) {
    return doCaso(estado.resposta) ? { semConfirmacao: true } : null
  }

  const emOrdem = [...mensagens].sort((a, b) => a.enviadaEm - b.enviadaEm)
  const viaDoPjCloser = emOrdem.find((m) => m.id === caso.mensagemDoCaso)?.via ?? null
  const fim = emOrdem.find((m) => m.id === estado.respostaId)?.enviadaEm ?? Infinity
  // Folga pela diferença de relógio entre o motor e o agentes.chat.
  const inicio = caso.perguntadaEm - 5_000
  let bloco: RespostaDoFundador | undefined
  for (const mensagem of emOrdem) {
    if (mensagem.enviadaEm <= inicio) continue
    if (mensagem.enviadaEm > fim) break
    const doPjCloser =
      mensagem.autor.tipo === 'pessoa' &&
      mensagem.via !== null &&
      (viaDoPjCloser === null || mensagem.via === viaDoPjCloser)
    if (doPjCloser) break
    if (mensagem.autor.tipo === 'agente') bloco = doCaso(mensagem.texto) ?? bloco
  }
  bloco ??= doCaso(estado.resposta)
  if (!bloco) return null
  return { resposta: { caso: caso.codigo, acao: bloco.acao, instrucao: bloco.instrucao } }
}
