// Medição do uso de IA: embrulha um modelo e entrega o uso de cada chamada a quem grava. A gravação
// nunca derruba a resposta: se falhar, o erro vai para o log e a resposta segue (decisão do
// fundador, 25/11/2026).
import type { IdDoModelo, ModeloDeIA, UsoDoModelo } from '../../contratos/ia'
import type { Instante } from '../../contratos/tempo'

export type AoUsarOModelo = (dados: {
  modelo: IdDoModelo
  uso: UsoDoModelo
  quando: Instante
}) => Promise<void>

export function comMedicao(
  modelo: ModeloDeIA,
  aoUsar: AoUsarOModelo,
  relogio: () => Instante = Date.now,
): ModeloDeIA {
  return {
    id: modelo.id,
    async gerar(pedido) {
      const resposta = await modelo.gerar(pedido)
      try {
        await aoUsar({ modelo: modelo.id, uso: resposta.uso, quando: relogio() })
      } catch (erro) {
        console.error('uso: a medição da IA falhou', {
          erro: erro instanceof Error ? erro.message : String(erro),
        })
      }
      return resposta
    },
  }
}
