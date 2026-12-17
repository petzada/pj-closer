// Só para testes: dublê do registro das tentativas de validação (`TentativasDaValidacao`), até a
// coluna `leads.validacao_tentada_em` chegar pela issue `serial`.
import type { Instante } from '../../contratos/tempo'
import type { TentativasDaValidacao } from '../validacao'

export function tentativasEmMemoria(): TentativasDaValidacao & { ultimas: Map<string, Instante> } {
  const ultimas = new Map<string, Instante>()
  return {
    ultimas,
    async tentadosDepoisDe(instante) {
      return [...ultimas].filter(([, quando]) => quando > instante).map(([id]) => id)
    },
    async registrar(leadIds, agora) {
      for (const id of leadIds) ultimas.set(id, agora)
    },
  }
}
