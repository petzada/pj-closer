// Geração de um texto curto com verificação: o modelo escreve, as regras conferem; se falhar, uma
// nova tentativa com a correção; se falhar de novo, entra o texto de reserva sem IA.
import type { TextoDoAgente } from '../contratos/agente'
import type { ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import { somarUso, USO_ZERO } from './modelos/precos'
import { limparTexto } from './primeira-mensagem'

export interface PedidoDeTextoVerificado {
  sistema: string
  /** Pedido ao modelo (vai como mensagem do "usuário"). */
  tarefa: string
  maxTokens: number
  temperatura: number
  /** Problemas do texto diante das regras. Lista vazia: pode enviar. */
  verificar: (texto: string) => string[]
  reserva: () => string
  sinal?: AbortSignal
}

export async function gerarTextoVerificado(
  modelo: ModeloDeIA,
  pedido: PedidoDeTextoVerificado,
): Promise<TextoDoAgente> {
  let uso: UsoDoModelo = USO_ZERO
  const problemas: string[] = []
  let correcao = ''

  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    const resposta = await modelo.gerar({
      sistema: pedido.sistema,
      mensagens: [{ papel: 'usuario', texto: `${pedido.tarefa}${correcao}` }],
      maxTokens: pedido.maxTokens,
      temperatura: pedido.temperatura,
      sinal: pedido.sinal,
    })
    uso = somarUso(uso, resposta.uso)
    const texto = limparTexto(resposta.texto)
    const encontrados =
      resposta.motivoDeParada === 'fim'
        ? pedido.verificar(texto)
        : [`o modelo parou antes do fim (${resposta.motivoDeParada})`]
    if (!encontrados.length) {
      return { texto, modelo: modelo.id, uso, origem: 'modelo', problemas }
    }
    problemas.push(...encontrados)
    correcao = ` A versão anterior foi recusada por: ${encontrados.join('; ')}. Corrija.`
  }

  return { texto: pedido.reserva(), modelo: modelo.id, uso, origem: 'modelo_padrao', problemas }
}
