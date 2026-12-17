// Testa as duas implementações com um `fetch` falso: nenhuma chamada sai para a internet.
import { describe, expect, it } from 'vitest'
import { ErroDoModelo, type PedidoDeGeracao } from '../../contratos/ia'
import { criarDeepSeek, MODELO_DEEPSEEK } from './deepseek'
import { criarHaiku, MODELO_HAIKU } from './haiku'
import { criarModelo, lerIdDoModelo } from './index'
import { custoEmDolares, horarioDePicoDaDeepSeek, somarUso } from './precos'

interface Chamada {
  url: string
  corpo: Record<string, unknown>
}

function fetchFalso(status: number, resposta: unknown, chamadas: Chamada[]): typeof fetch {
  return (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof entrada === 'string' ? entrada : entrada.toString()
    chamadas.push({ url, corpo: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(JSON.stringify(resposta), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

const PEDIDO: PedidoDeGeracao = {
  sistema: 'instruções',
  mensagens: [
    { papel: 'usuario', texto: 'oi' },
    { papel: 'assistente', texto: 'olá' },
    { papel: 'usuario', texto: 'quanto custa?' },
  ],
  maxTokens: 300,
  temperatura: 0.5,
  esquemaJson: { type: 'object', properties: { acao: { type: 'string' } } },
}

describe('Haiku', () => {
  it('monta o pedido e lê texto, JSON e uso', async () => {
    const chamadas: Chamada[] = []
    const modelo = criarHaiku({
      apiKey: 'chave-falsa',
      baseURL: 'https://anthropic.teste',
      fetch: fetchFalso(
        200,
        {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: MODELO_HAIKU,
          content: [{ type: 'text', text: '{"acao":"responder"}' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 50, output_tokens: 10, cache_read_input_tokens: 30 },
        },
        chamadas,
      ),
    })
    const resposta = await modelo.gerar(PEDIDO)
    expect(resposta).toMatchObject({
      json: { acao: 'responder' },
      motivoDeParada: 'fim',
      modeloExato: MODELO_HAIKU,
      uso: { tokensEntrada: 80, tokensSaida: 10, tokensEmCache: 30 },
    })
    const corpo = chamadas[0].corpo
    expect(corpo.model).toBe(MODELO_HAIKU)
    expect(corpo.temperature).toBeUndefined()
    expect(corpo.output_config).toMatchObject({ format: { type: 'json_schema' } })
    expect((corpo.messages as unknown[]).length).toBe(3)
  })

  it('traduz chave recusada em erro que não se repete', async () => {
    const modelo = criarHaiku({
      apiKey: 'chave-falsa',
      baseURL: 'https://anthropic.teste',
      repeticoes: 0,
      fetch: fetchFalso(
        401,
        { type: 'error', error: { type: 'authentication_error', message: 'x' } },
        [],
      ),
    })
    await expect(modelo.gerar(PEDIDO)).rejects.toMatchObject({
      name: 'ErroDoModelo',
      modelo: 'haiku',
      tentarDeNovo: false,
      status: 401,
    })
  })
})

describe('DeepSeek', () => {
  it('manda o esquema nas instruções, pede JSON e desliga o raciocínio', async () => {
    const chamadas: Chamada[] = []
    const modelo = criarDeepSeek({
      apiKey: 'chave-falsa',
      baseURL: 'https://deepseek.teste',
      fetch: fetchFalso(
        200,
        {
          id: 'c1',
          object: 'chat.completion',
          created: 1,
          model: MODELO_DEEPSEEK,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: '{"acao":"encerrar"}' },
              finish_reason: 'stop',
            },
          ],
          usage: {
            prompt_tokens: 70,
            completion_tokens: 8,
            total_tokens: 78,
            prompt_cache_hit_tokens: 64,
          },
        },
        chamadas,
      ),
    })
    const resposta = await modelo.gerar(PEDIDO)
    expect(resposta).toMatchObject({
      json: { acao: 'encerrar' },
      motivoDeParada: 'fim',
      uso: { tokensEntrada: 70, tokensSaida: 8, tokensEmCache: 64 },
    })
    const corpo = chamadas[0].corpo
    expect(corpo.model).toBe(MODELO_DEEPSEEK)
    expect(corpo.response_format).toEqual({ type: 'json_object' })
    expect(corpo.thinking).toEqual({ type: 'disabled' })
    const mensagens = corpo.messages as { role: string; content: string }[]
    expect(mensagens[0].role).toBe('system')
    expect(mensagens[0].content).toMatch(/JSON/)
  })

  it('pede de novo uma vez quando o modo JSON devolve só espaços', async () => {
    const chamadas: Chamada[] = []
    const respostas = ['   ', '{"acao":"responder"}']
    const fetchEmSequencia = (async (_entrada: RequestInfo | URL, init?: RequestInit) => {
      chamadas.push({ url: '', corpo: JSON.parse(String(init?.body ?? '{}')) })
      const conteudo = respostas.shift() ?? ''
      return new Response(
        JSON.stringify({
          id: 'c',
          object: 'chat.completion',
          created: 1,
          model: MODELO_DEEPSEEK,
          choices: [
            { index: 0, message: { role: 'assistant', content: conteudo }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch
    const modelo = criarDeepSeek({
      apiKey: 'chave-falsa',
      baseURL: 'https://deepseek.teste',
      fetch: fetchEmSequencia,
    })
    const resposta = await modelo.gerar(PEDIDO)
    expect(chamadas).toHaveLength(2)
    expect(resposta.json).toEqual({ acao: 'responder' })
    expect(resposta.uso).toEqual({ tokensEntrada: 20, tokensSaida: 10, tokensEmCache: 0 })
  })

  it('limite de taxa pode ser repetido', async () => {
    const modelo = criarDeepSeek({
      apiKey: 'chave-falsa',
      baseURL: 'https://deepseek.teste',
      repeticoes: 0,
      fetch: fetchFalso(429, { error: { message: 'calma' } }, []),
    })
    await expect(modelo.gerar({ ...PEDIDO, esquemaJson: undefined })).rejects.toMatchObject({
      modelo: 'deepseek-flash',
      tentarDeNovo: true,
    })
  })
})

describe('criarModelo', () => {
  it('escolhe pela variável MODELO_DE_IA', () => {
    expect(criarModelo({ MODELO_DE_IA: 'haiku', ANTHROPIC_API_KEY: 'x' }).id).toBe('haiku')
    expect(criarModelo({ MODELO_DE_IA: 'deepseek-flash', DEEPSEEK_API_KEY: 'x' }).id).toBe(
      'deepseek-flash',
    )
    expect(criarModelo({ MODELO_DE_IA: 'haiku', DEEPSEEK_API_KEY: 'x' }, 'deepseek-flash').id).toBe(
      'deepseek-flash',
    )
  })

  it('falha com mensagem clara sem chave ou com modelo desconhecido', () => {
    expect(() => criarModelo({ MODELO_DE_IA: 'haiku' })).toThrow(ErroDoModelo)
    expect(() => criarModelo({ MODELO_DE_IA: 'deepseek-flash' })).toThrow(/DEEPSEEK_API_KEY/)
    expect(() => lerIdDoModelo('gpt')).toThrow(/MODELO_DE_IA inválido/)
  })
})

describe('preços', () => {
  it('calcula o custo com e sem cache', () => {
    const uso = { tokensEntrada: 1_000_000, tokensSaida: 1_000_000, tokensEmCache: 0 }
    expect(custoEmDolares('haiku', uso)).toBeCloseTo(0.6)
    const domingo = new Date('2026-11-08T08:00:00Z')
    expect(custoEmDolares('deepseek-flash', uso, domingo)).toBeCloseTo(0.75)
    const segundaNoPico = new Date('2026-11-09T07:00:00Z')
    expect(horarioDePicoDaDeepSeek(segundaNoPico)).toBe(true)
    expect(custoEmDolares('deepseek-flash', uso, segundaNoPico)).toBeCloseTo(1.5)
    expect(
      custoEmDolares('haiku', {
        tokensEntrada: 1_000_000,
        tokensSaida: 0,
        tokensEmCache: 1_000_000,
      }),
    ).toBeCloseTo(0.01)
  })

  it('soma usos', () => {
    expect(
      somarUso(
        { tokensEntrada: 1, tokensSaida: 2 },
        { tokensEntrada: 3, tokensSaida: 4, tokensEmCache: 5 },
      ),
    ).toEqual({ tokensEntrada: 4, tokensSaida: 6, tokensEmCache: 5 })
  })
})
