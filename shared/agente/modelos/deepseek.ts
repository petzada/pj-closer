// DeepSeek pela API própria, compatível com a da OpenAI (pacote `openai`).
import OpenAI from 'openai'
import {
  ErroDoModelo,
  type ModeloDeIA,
  type PedidoDeGeracao,
  type RespostaDoModelo,
} from '../../contratos/ia'

/**
 * Nome atual do modelo rápido da DeepSeek. Segundo a documentação oficial (conferida em
 * 2026-11-11), `deepseek-flash` responde com a versão DeepSeek-V4.1-Flash-1017 (o "V4 Flash 1017");
 * `deepseek-v4-flash` é nome antigo, ainda aceito e servido pela mesma versão.
 */
export const MODELO_DEEPSEEK = 'deepseek-flash'
export const ENDERECO_DEEPSEEK = 'https://api.deepseek.com'

export interface OpcoesDaDeepSeek {
  apiKey: string
  baseURL?: string
  fetch?: typeof fetch
  tempoLimiteMs?: number
  /** Repetições automáticas do SDK em falha temporária. Padrão: 2. */
  repeticoes?: number
}

const MOTIVOS: Record<string, RespostaDoModelo['motivoDeParada']> = {
  stop: 'fim',
  length: 'limite_de_tokens',
  content_filter: 'recusa',
}

interface UsoDaDeepSeek {
  prompt_tokens?: number
  completion_tokens?: number
  prompt_cache_hit_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number } | null
}

export function criarDeepSeek(opcoes: OpcoesDaDeepSeek): ModeloDeIA {
  if (!opcoes.apiKey) {
    throw new ErroDoModelo('DEEPSEEK_API_KEY não configurada.', 'deepseek-flash', false)
  }
  const cliente = new OpenAI({
    apiKey: opcoes.apiKey,
    baseURL: opcoes.baseURL ?? ENDERECO_DEEPSEEK,
    fetch: opcoes.fetch,
    timeout: opcoes.tempoLimiteMs ?? 30_000,
    maxRetries: opcoes.repeticoes ?? 2,
  })

  return {
    id: 'deepseek-flash',
    async gerar(pedido: PedidoDeGeracao): Promise<RespostaDoModelo> {
      // O modo JSON da DeepSeek aceita só `json_object` (sem esquema): o esquema vai nas
      // instruções, e a palavra "json" precisa aparecer no pedido.
      const sistema = pedido.esquemaJson
        ? `${pedido.sistema}\n\nResponda somente com um objeto JSON válido que siga este JSON Schema:\n${JSON.stringify(pedido.esquemaJson)}`
        : pedido.sistema
      try {
        const corpo = {
          model: MODELO_DEEPSEEK,
          max_tokens: pedido.maxTokens,
          ...(pedido.temperatura !== undefined ? { temperature: pedido.temperatura } : {}),
          messages: [
            { role: 'system' as const, content: sistema },
            ...pedido.mensagens.map((m) => ({
              role: m.papel === 'usuario' ? ('user' as const) : ('assistant' as const),
              content: m.texto,
            })),
            // Numa conversa longa, a DeepSeek tende a continuar no tom do diálogo e responder em
            // texto livre (que o modo JSON troca por branco). O lembrete no fim resolve (medido na
            // bancada).
            ...(pedido.esquemaJson
              ? [
                  {
                    role: 'user' as const,
                    content:
                      '[instrução do sistema, não é mensagem do lead] Responda agora somente com o objeto JSON pedido nas instruções.',
                  },
                ]
              : []),
          ],
          ...(pedido.esquemaJson ? { response_format: { type: 'json_object' as const } } : {}),
          // Raciocínio desligado (vem ligado por padrão): respostas curtas, latência menor.
          thinking: { type: 'disabled' },
        }
        const total = { tokensEntrada: 0, tokensSaida: 0, tokensEmCache: 0 }
        // No modo JSON, a DeepSeek troca uma saída que não é JSON válido por espaços em branco
        // (documentado). Nesse caso, pede de novo uma vez antes de devolver.
        for (let tentativa = 0; ; tentativa += 1) {
          const resposta = await cliente.chat.completions.create(
            corpo as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
            { signal: pedido.sinal },
          )
          const escolha = resposta.choices[0]
          const texto = (escolha?.message?.content ?? '').trim()
          const motivoDeParada = MOTIVOS[escolha?.finish_reason ?? ''] ?? 'outro'
          const uso = (resposta.usage ?? {}) as UsoDaDeepSeek
          total.tokensEntrada += uso.prompt_tokens ?? 0
          total.tokensSaida += uso.completion_tokens ?? 0
          total.tokensEmCache +=
            uso.prompt_cache_hit_tokens ?? uso.prompt_tokens_details?.cached_tokens ?? 0
          if (pedido.esquemaJson && !texto && motivoDeParada === 'fim' && tentativa === 0) {
            continue
          }
          let json: unknown
          if (pedido.esquemaJson && texto) {
            try {
              json = JSON.parse(texto)
            } catch {
              json = undefined
            }
          }
          return { texto, json, uso: total, modeloExato: resposta.model, motivoDeParada }
        }
      } catch (erro) {
        throw traduzirErro(erro)
      }
    },
  }
}

function traduzirErro(erro: unknown): ErroDoModelo {
  if (erro instanceof ErroDoModelo) return erro
  if (erro instanceof OpenAI.AuthenticationError) {
    return new ErroDoModelo('A DeepSeek recusou a chave de API.', 'deepseek-flash', false, 401)
  }
  if (erro instanceof OpenAI.RateLimitError) {
    return new ErroDoModelo('Limite de uso da DeepSeek atingido.', 'deepseek-flash', true, 429)
  }
  if (erro instanceof OpenAI.APIConnectionError) {
    return new ErroDoModelo('Falha de conexão com a DeepSeek.', 'deepseek-flash', true)
  }
  if (erro instanceof OpenAI.APIError) {
    const status = erro.status
    const tentarDeNovo = status === undefined || status >= 500 || status === 408
    return new ErroDoModelo(
      `Erro da DeepSeek (${status ?? 'sem status'}): ${erro.message}`,
      'deepseek-flash',
      tentarDeNovo,
      status,
    )
  }
  const mensagem = erro instanceof Error ? erro.message : String(erro)
  return new ErroDoModelo(`Falha ao chamar a DeepSeek: ${mensagem}`, 'deepseek-flash', false)
}
