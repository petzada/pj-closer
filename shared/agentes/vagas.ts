// Vagas de agentes da conta (RF15, RF50). O agente é a unidade do plano (D6.1): cada um é um
// número, um perfil e uma cadência, e mora na tabela herdada `vendedores` (M0.3). O principal vem
// com a conta e nunca sai; os outros ocupam as vagas do plano e dos agentes adicionais comprados.
//
// Regras puras: sem banco, sem relógio. Quem lê o plano da conta é o E9 (dono dos planos).
import type { PlanoDaFaseA } from '../contratos/checkout'
import type { EstadoDoVendedor, IdVendedor, PapelDoVendedor } from '../contratos/vendedor'

/**
 * Agentes inclusos em cada plano (RF50, tabela do PRD: 1, 2 e 5). Dublê até o E9.1, dono dos
 * planos e preços, gravar o plano da conta e publicar a capacidade dele.
 */
export const AGENTES_DO_PLANO: Readonly<Record<PlanoDaFaseA, number>> = {
  inicial: 1,
  crescimento: 2,
  escala: 5,
}

/** Vagas de agente da conta: as do plano mais os agentes adicionais (R$ 197/mês cada, D22.2). */
export function vagasDeAgentes(plano: PlanoDaFaseA, agentesAdicionais: number): number {
  const adicionais = Number.isFinite(agentesAdicionais) ? Math.floor(agentesAdicionais) : 0
  return AGENTES_DO_PLANO[plano] + Math.max(0, adicionais)
}

/** O que as regras de vaga leem de cada agente (uma linha de `vendedores`). */
export interface AgenteParaVaga {
  id: IdVendedor
  papel: PapelDoVendedor
  estado: EstadoDoVendedor
  apagadoEm: number | null
  criadoEm: number
}

/** O agente ainda existe para a conta: não encerrado nem apagado. */
function vivo(agente: AgenteParaVaga): boolean {
  return agente.estado !== 'encerrado' && agente.apagadoEm === null
}

/**
 * Os agentes que cabem nas vagas: o principal sempre, depois os outros vivos por ordem de criação
 * (e de id, no empate). Quando a conta desce de plano, os mais novos ficam de fora e param; os mais
 * antigos, que já têm número aquecido e conversas, seguem.
 */
export function agentesNasVagas(
  agentes: readonly AgenteParaVaga[],
  vagas: number,
): Set<IdVendedor> {
  const dentro = new Set<IdVendedor>()
  const principal = agentes.find((a) => a.papel === 'principal' && vivo(a))
  if (principal) dentro.add(principal.id)
  const outros = agentes
    .filter((a) => a.papel !== 'principal' && vivo(a))
    .sort((a, b) => a.criadoEm - b.criadoEm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const agente of outros) {
    if (dentro.size >= vagas) break
    dentro.add(agente.id)
  }
  return dentro
}

/** Cabe mais um agente? O principal ocupa uma vaga mesmo quando o plano não tem nenhuma. */
export function podeCriarAgente(agentes: readonly AgenteParaVaga[], vagas: number): boolean {
  const ocupadas = agentes.filter(vivo).length
  return ocupadas < vagas
}
