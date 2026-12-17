// Claude Haiku pela API da Anthropic.
import Anthropic from '@anthropic-ai/sdk'
import {
  ErroDoModelo,
  type ModeloDeIA,
  type PedidoDeGeracao,
  type RespostaDoModelo,
} from '../../contratos/ia'

/** Haiku mais recente (documentação oficial da Anthropic, conferida em 2026-11-11). */
export const MODELO_HAIKU = 'claude-haiku-5-5'

export interface OpcoesDoHaiku {
  apiKey: string
  /** Para testes: troca o endereço da API. */
  baseURL?: string
  /** Para testes: troca o `fetch`. */
  fetch?: typeof fetch
  /** Tempo máximo de cada chamada, em milissegundos. */
  tempoLimiteMs?: number
  /** Repetições automáticas do SDK em falha temporária. Padrão: 2. */
  repeticoes?: number
}

const MOTIVOS: Record<string, RespostaDoModelo['motivoDeParada']> = {
  end_turn: 'fim',
  stop_sequence: 'fim',
  max_tokens: 'limite_de_tokens',
  refusal: 'recusa',
}

export function criarHaiku(opcoes: OpcoesDoHaiku): ModeloDeIA {
  if (!opcoes.apiKey) {
    throw new ErroDoModelo('ANTHROPIC_API_KEY não configurada.', 'haiku', false)
  }
  const cliente = new Anthropic({
    apiKey: opcoes.apiKey,
    baseURL: opcoes.baseURL,
    fetch: opcoes.fetch,
    timeout: opcoes.tempoLimiteMs ?? 30_000,
    maxRetries: opcoes.repeticoes ?? 2,
  })

  return {
    id: 'haiku',
    async gerar(pedido: PedidoDeGeracao): Promise<RespostaDoModelo> {
      try {
        // O Haiku 5.5 recusa `temperature` fora do padrão: o campo do pedido é ignorado aqui.
        // Raciocínio desligado: respostas curtas de conversa, onde a latência pesa mais.
        const resposta = await cliente.messages.create(
          {
            model: MODELO_HAIKU,
            max_tokens: pedido.maxTokens,
            thinking: { type: 'disabled' },
            system: [{ type: 'text', text: pedido.sistema, cache_control: { type: 'ephemeral' } }],
            messages: pedido.mensagens.map((m) => ({
              role: m.papel === 'usuario' ? ('user' as const) : ('assistant' as const),
              content: m.texto,
            })),
            ...(pedido.esquemaJson
              ? {
                  output_config: {
                    format: { type: 'json_schema' as const, schema: pedido.esquemaJson },
                  },
                }
              : {}),
          },
          { signal: pedido.sinal },
        )

        const texto = resposta.content
          .map((bloco) => (bloco.type === 'text' ? bloco.text : ''))
          .join('')
          .trim()
        const motivoDeParada = MOTIVOS[resposta.stop_reason ?? ''] ?? 'outro'
        let json: unknown
        if (pedido.esquemaJson && motivoDeParada === 'fim') {
          try {
            json = JSON.parse(texto)
          } catch {
            json = undefined
          }
        }
        const lidos = resposta.usage.cache_read_input_tokens ?? 0
        const gravados = resposta.usage.cache_creation_input_tokens ?? 0
        return {
          texto,
          json,
          uso: {
            tokensEntrada: resposta.usage.input_tokens + lidos + gravados,
            tokensSaida: resposta.usage.output_tokens,
            tokensEmCache: lidos,
          },
          modeloExato: resposta.model,
          motivoDeParada,
        }
      } catch (erro) {
        throw traduzirErro(erro)
      }
    },
  }
}

function traduzirErro(erro: unknown): ErroDoModelo {
  if (erro instanceof ErroDoModelo) return erro
  if (erro instanceof Anthropic.AuthenticationError) {
    return new ErroDoModelo('A Anthropic recusou a chave de API.', 'haiku', false, erro.status)
  }
  if (erro instanceof Anthropic.RateLimitError) {
    return new ErroDoModelo('Limite de uso da Anthropic atingido.', 'haiku', true, erro.status)
  }
  if (erro instanceof Anthropic.APIConnectionError) {
    return new ErroDoModelo('Falha de conexão com a Anthropic.', 'haiku', true)
  }
  if (erro instanceof Anthropic.APIError) {
    const status = erro.status
    const tentarDeNovo = status === undefined || status >= 500 || status === 408 || status === 409
    return new ErroDoModelo(
      `Erro da Anthropic (${status ?? 'sem status'}): ${erro.message}`,
      'haiku',
      tentarDeNovo,
      status,
    )
  }
  const mensagem = erro instanceof Error ? erro.message : String(erro)
  return new ErroDoModelo(`Falha ao chamar o Haiku: ${mensagem}`, 'haiku', false)
}
