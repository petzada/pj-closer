// Modelo simulado para os testes: devolve respostas prontas, em ordem, e guarda os pedidos.
// Nunca chama API real.
import type { IdDoModelo, ModeloDeIA, PedidoDeGeracao, RespostaDoModelo } from '../../contratos/ia'

export type RespostaSimulada =
  | string
  | { json: unknown }
  | Partial<RespostaDoModelo>
  | ((pedido: PedidoDeGeracao) => string | { json: unknown } | Partial<RespostaDoModelo>)

export interface ModeloSimulado extends ModeloDeIA {
  pedidos: PedidoDeGeracao[]
}

export function modeloSimulado(
  respostas: RespostaSimulada[],
  id: IdDoModelo = 'haiku',
): ModeloSimulado {
  const fila = [...respostas]
  const pedidos: PedidoDeGeracao[] = []
  return {
    id,
    pedidos,
    async gerar(pedido) {
      pedidos.push(pedido)
      const proxima = fila.shift()
      if (proxima === undefined) throw new Error('O modelo simulado ficou sem respostas.')
      const valor = typeof proxima === 'function' ? proxima(pedido) : proxima
      const base: RespostaDoModelo = {
        texto: '',
        uso: { tokensEntrada: 100, tokensSaida: 20, tokensEmCache: 0 },
        modeloExato: `${id}-simulado`,
        motivoDeParada: 'fim',
      }
      if (typeof valor === 'string') return { ...base, texto: valor }
      if ('json' in valor && Object.keys(valor).length === 1) {
        return { ...base, texto: JSON.stringify(valor.json), json: valor.json }
      }
      return { ...base, ...(valor as Partial<RespostaDoModelo>) }
    },
  }
}
