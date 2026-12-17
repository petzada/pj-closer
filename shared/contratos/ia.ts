// Interface do modelo de IA. As implementações (Haiku e DeepSeek) são da T12, em `shared/agente`.

export const MODELOS_DE_IA = ['haiku', 'deepseek-flash'] as const
/** `haiku`: Claude Haiku pela API da Anthropic. `deepseek-flash`: V4 Flash 1017 pela API da DeepSeek. */
export type IdDoModelo = (typeof MODELOS_DE_IA)[number]

export interface MensagemDoModelo {
  papel: 'usuario' | 'assistente'
  texto: string
}

export interface PedidoDeGeracao {
  /** Instruções fixas (regras da plataforma, perfil de oferta). Parte estável do pedido. */
  sistema: string
  mensagens: MensagemDoModelo[]
  maxTokens: number
  temperatura?: number
  /** JSON Schema da resposta, quando a saída precisa ser estruturada. O modelo devolve o objeto em `json`. */
  esquemaJson?: Record<string, unknown>
  sinal?: AbortSignal
}

export interface UsoDoModelo {
  tokensEntrada: number
  tokensSaida: number
  /** Tokens de entrada lidos do cache, quando o provedor informa. */
  tokensEmCache?: number
}

export interface RespostaDoModelo {
  texto: string
  /** Preenchido quando o pedido trouxe `esquemaJson`. Quem chama valida o formato. */
  json?: unknown
  uso: UsoDoModelo
  /** Nome exato do modelo que respondeu, como o provedor devolve. */
  modeloExato: string
  motivoDeParada: 'fim' | 'limite_de_tokens' | 'recusa' | 'outro'
}

export interface ModeloDeIA {
  readonly id: IdDoModelo
  gerar(pedido: PedidoDeGeracao): Promise<RespostaDoModelo>
}

/** Falha ao chamar o provedor de IA. `tentarDeNovo` diz se vale repetir (limite de taxa, indisponibilidade). */
export class ErroDoModelo extends Error {
  constructor(
    mensagem: string,
    public readonly modelo: IdDoModelo,
    public readonly tentarDeNovo: boolean,
    public readonly status?: number,
  ) {
    super(mensagem)
    this.name = 'ErroDoModelo'
  }
}
