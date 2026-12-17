// Qual quadro da leitura do site (E2.1: 01 CNPJ, 02 site, 03 perfil gerado) a conta vê ao abrir
// `/comecar`. Regra pura: sai do que já foi gravado, nunca de um passo guardado no navegador.
import { ETAPAS_DO_ONBOARDING, type EtapaDoOnboarding, type PapelDaConta } from '../contratos/conta'

export type QuadroDaLeitura = 'cnpj' | 'site' | 'perfil'

export interface SituacaoDaLeitura {
  etapa: EtapaDoOnboarding
  papel: PapelDaConta
  cnpj: string | null
  /** Já há proposta gravada (`repositorioDoPerfilProposto(...).obter()`). */
  propostaGravada: boolean
}

const posicao = (etapa: EtapaDoOnboarding) => ETAPAS_DO_ONBOARDING.indexOf(etapa)

/**
 * O quadro que falta, ou `null` quando a leitura já passou (segue o resto do onboarding).
 * - Onboarding concluído: só o CNPJ, para a conta de cliente que concluiu sem ele (RF1); a do
 *   fundador fica isenta.
 * - Perfil confirmado (etapa `amostra` ou adiante): nada.
 * - Senão: CNPJ, depois o site, depois o perfil para conferir.
 */
export function quadroDaLeitura(situacao: SituacaoDaLeitura): QuadroDaLeitura | null {
  if (situacao.etapa === 'concluido') {
    return situacao.cnpj === null && situacao.papel !== 'fundador' ? 'cnpj' : null
  }
  if (posicao(situacao.etapa) >= posicao('amostra')) return null
  if (!situacao.cnpj) return 'cnpj'
  return situacao.propostaGravada ? 'perfil' : 'site'
}
