// Só para testes: dublê da situação cadastral na base (`SituacaoNaBase`), até a base da Receita
// própria (issue `serial` #113) trazer as empresas de qualquer situação.
import type { SituacaoNaBase } from '../validacao'

export function situacaoEmMemoria(porCnpj: Record<string, 'ativa' | 'inativa'>): SituacaoNaBase {
  return {
    async situacoesPorCnpjs(cnpjs) {
      return new Map(
        cnpjs.flatMap((cnpj) => (porCnpj[cnpj] ? [[cnpj, porCnpj[cnpj]] as const] : [])),
      )
    },
  }
}
