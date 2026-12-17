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

/** Ordem de antiguidade: o mais antigo primeiro (e o menor id, no empate). */
function porAntiguidade(a: AgenteParaVaga, b: AgenteParaVaga): number {
  return a.criadoEm - b.criadoEm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/**
 * Os agentes que cabem nas vagas (RF15, descida de plano). O principal sempre, mesmo com zero vagas.
 * Depois, os que o gestor escolheu manter (`escolhidos`, a escolha da descida de plano), e por fim,
 * nas vagas que sobrarem, os outros vivos do mais antigo ao mais novo. Sem escolha, quem para são os
 * mais novos; os mais antigos, que já têm número aquecido e conversas, seguem.
 *
 * Escolha com agente que não existe mais, encerrado ou o próprio principal é ignorada nesse item; a
 * escolha com mais agentes que as vagas fica com os escolhidos mais antigos (a tela confere antes,
 * com `conferirEscolhaDaDescida`).
 */
export function agentesNasVagas(
  agentes: readonly AgenteParaVaga[],
  vagas: number,
  escolhidos: readonly IdVendedor[] | null = null,
): Set<IdVendedor> {
  const dentro = new Set<IdVendedor>()
  const principal = agentes.find((a) => a.papel === 'principal' && vivo(a))
  if (principal) dentro.add(principal.id)
  const outros = agentes.filter((a) => a.papel !== 'principal' && vivo(a)).sort(porAntiguidade)
  const escolha = new Set(escolhidos ?? [])
  const naOrdem = [
    ...outros.filter((a) => escolha.has(a.id)),
    ...outros.filter((a) => !escolha.has(a.id)),
  ]
  for (const agente of naOrdem) {
    if (dentro.size >= vagas) break
    dentro.add(agente.id)
  }
  return dentro
}

export type ProblemaDaEscolhaDaDescida =
  /** Mais agentes escolhidos que as vagas do plano novo (o principal ocupa uma). */
  | 'passa_das_vagas'
  /** O principal não entra na escolha: ele nunca para. */
  | 'inclui_o_principal'
  /** Agente que não é da conta, encerrado ou apagado. */
  | 'agente_invalido'

/**
 * Confere a escolha do gestor na descida de plano: quais agentes, além do principal, continuam. A
 * tela mostra o problema e não grava; a regra de trabalho (`agentesNasVagas`) aguenta escolha
 * vencida mesmo assim.
 *
 * `agentes` são os que ocupam vaga do plano: passe `repositorioDeAgentes(...).doPlano()`, nunca a
 * lista inteira de vendedores. O adicional comprado à parte no Garimpo (com linha em `adicionais`)
 * tem a vaga dele, não entra na escolha e, se vier na lista, conta como vaga do plano por engano.
 */
export function conferirEscolhaDaDescida(
  agentes: readonly AgenteParaVaga[],
  vagas: number,
  escolhidos: readonly IdVendedor[],
):
  | { ok: true; ficam: Set<IdVendedor>; param: Set<IdVendedor> }
  | {
      ok: false
      problema: ProblemaDaEscolhaDaDescida
    } {
  const unicos = [...new Set(escolhidos)]
  const porId = new Map(agentes.map((a) => [a.id, a]))
  for (const id of unicos) {
    const agente = porId.get(id)
    if (!agente || !vivo(agente)) return { ok: false, problema: 'agente_invalido' }
    if (agente.papel === 'principal') return { ok: false, problema: 'inclui_o_principal' }
  }
  if (unicos.length > Math.max(0, vagas - 1)) return { ok: false, problema: 'passa_das_vagas' }
  const ficam = agentesNasVagas(agentes, vagas, unicos)
  const param = new Set(agentes.filter((a) => vivo(a) && !ficam.has(a.id)).map((a) => a.id))
  return { ok: true, ficam, param }
}

/** Cabe mais um agente? O principal ocupa uma vaga mesmo quando o plano não tem nenhuma. */
export function podeCriarAgente(agentes: readonly AgenteParaVaga[], vagas: number): boolean {
  const ocupadas = agentes.filter(vivo).length
  return ocupadas < vagas
}
