// Os preços de cada plano para a conta que abre o /assinar (seção 20). Função pura: os valores vêm
// do servidor (`precosParaAssinar`, a mesma decisão que `reservarVaga` grava), e aqui só viram o
// formato dos cartões da tela. Nenhuma regra de preço mora aqui.
import type { OfertaDeAssinatura } from '@/app/api/assinatura/_lib/tratadores'
import type { PrecosDaConta } from './vitrine'
import type { PlanoDaTrocaHerdada } from '@shared/assinatura/planos'

export function precosDosPlanosDaConta(
  precos: NonNullable<OfertaDeAssinatura['precosPorPlano']>,
): Record<PlanoDaTrocaHerdada, PrecosDaConta> {
  const doPlano = (plano: PlanoDaTrocaHerdada): PrecosDaConta => {
    const mensal = precos[plano].mensal
    return {
      mensalCentavos: mensal.precoCentavos,
      anualCentavos: precos[plano].anual.precoCentavos,
      desconto: mensal.desconto
        ? { cheioCentavos: mensal.desconto.cheioCentavos, validoAte: mensal.desconto.validoAte }
        : null,
    }
  }
  return { crescimento: doPlano('crescimento'), inicial: doPlano('inicial') }
}
