// Escolha do modelo pela variável `MODELO_DE_IA` (`haiku` ou `deepseek-flash`).
import { ErroDoModelo, MODELOS_DE_IA, type IdDoModelo, type ModeloDeIA } from '../../contratos/ia'
import { mascararDadosSensiveis } from '../mascarar'
import { criarDeepSeek } from './deepseek'
import { criarHaiku } from './haiku'

export { criarDeepSeek, ENDERECO_DEEPSEEK, MODELO_DEEPSEEK } from './deepseek'
export { criarHaiku, MODELO_HAIKU } from './haiku'
export { custoEmDolares, somarUso, tabelaDePreco, USO_ZERO } from './precos'

/** O que a escolha do modelo lê do ambiente (cabe em `AmbienteComum` e em `process.env`). */
export interface AmbienteDoModelo {
  MODELO_DE_IA?: string
  ANTHROPIC_API_KEY?: string
  DEEPSEEK_API_KEY?: string
}

export function lerIdDoModelo(valor: string | undefined): IdDoModelo {
  const id = (valor ?? '').trim()
  if ((MODELOS_DE_IA as readonly string[]).includes(id)) return id as IdDoModelo
  throw new Error(`MODELO_DE_IA inválido: "${id}". Use um destes: ${MODELOS_DE_IA.join(', ')}.`)
}

/**
 * Rede de proteção: toda mensagem da conversa passa pela mascaragem de dados sensíveis antes de ir
 * ao provedor, mesmo que quem montou o pedido tenha esquecido (`../mascarar.ts`). Idempotente.
 */
export function comMascaragem(modelo: ModeloDeIA): ModeloDeIA {
  return {
    id: modelo.id,
    gerar: (pedido) =>
      modelo.gerar({
        ...pedido,
        mensagens: pedido.mensagens.map((m) => ({ ...m, texto: mascararDadosSensiveis(m.texto) })),
      }),
  }
}

/** Cria o modelo indicado. Sem `id`, usa `MODELO_DE_IA`. Falha com mensagem clara se faltar chave. */
export function criarModelo(ambiente: AmbienteDoModelo, id?: IdDoModelo): ModeloDeIA {
  const escolhido = id ?? lerIdDoModelo(ambiente.MODELO_DE_IA)
  if (escolhido === 'haiku') {
    if (!ambiente.ANTHROPIC_API_KEY) {
      throw new ErroDoModelo('ANTHROPIC_API_KEY não configurada.', 'haiku', false)
    }
    return comMascaragem(criarHaiku({ apiKey: ambiente.ANTHROPIC_API_KEY }))
  }
  if (!ambiente.DEEPSEEK_API_KEY) {
    throw new ErroDoModelo('DEEPSEEK_API_KEY não configurada.', 'deepseek-flash', false)
  }
  return comMascaragem(criarDeepSeek({ apiKey: ambiente.DEEPSEEK_API_KEY }))
}
