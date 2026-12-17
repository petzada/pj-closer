// Campanhas em foco (entrega 4.3, decisão do fundador de 26/11/2026): até 2 campanhas de cada
// vendedor recebem abordagens novas, uma de cada vez (A, B, A, B...). As outras ativas do vendedor
// esperam na fila dele, na ordem de prioridade do usuário, e entram em foco sozinhas quando uma vaga
// abre. Retomadas saem de qualquer campanha ativa, em foco ou não. Cada vendedor tem as próprias
// vagas (seção 16): as campanhas de um vendedor nunca disputam vaga com as de outro.

import type { EstadoDaCampanha } from '../contratos/campanha'

export const VAGAS_DE_FOCO = 2

export interface CampanhaParaFoco {
  id: string
  /** Vendedor da campanha: as vagas são por vendedor. */
  vendedorId: string
  estado: EstadoDaCampanha
  emFoco: boolean
  prioridade: number
  criadoEm: number
  /** Tem abordagem pendente na fila. */
  temFila: boolean
}

export interface AjusteDoFoco {
  /** Saem do foco: pausadas, arquivadas, concluídas ou sem empresa na fila. */
  sair: string[]
  /** Entram no foco, na ordem da fila. */
  entrar: string[]
}

const naOrdem = (a: CampanhaParaFoco, b: CampanhaParaFoco) =>
  a.prioridade - b.prioridade || a.criadoEm - b.criadoEm || a.id.localeCompare(b.id)

/**
 * Quem sai e quem entra no foco para as vagas de cada vendedor ficarem ocupadas por campanhas com
 * fila.
 */
export function ajustarFoco(campanhas: readonly CampanhaParaFoco[]): AjusteDoFoco {
  const porVendedor = new Map<string, CampanhaParaFoco[]>()
  for (const campanha of campanhas) {
    const lista = porVendedor.get(campanha.vendedorId) ?? []
    lista.push(campanha)
    porVendedor.set(campanha.vendedorId, lista)
  }
  const ajuste: AjusteDoFoco = { sair: [], entrar: [] }
  for (const lista of porVendedor.values()) {
    const doVendedor = ajustarFocoDoVendedor(lista)
    ajuste.sair.push(...doVendedor.sair)
    ajuste.entrar.push(...doVendedor.entrar)
  }
  return ajuste
}

function ajustarFocoDoVendedor(campanhas: readonly CampanhaParaFoco[]): AjusteDoFoco {
  const podeFicar = (c: CampanhaParaFoco) => c.estado === 'ativa' && c.temFila
  const sair = campanhas.filter((c) => c.emFoco && !podeFicar(c)).map((c) => c.id)
  const ficam = campanhas.filter((c) => c.emFoco && podeFicar(c)).length
  const vagas = Math.max(0, VAGAS_DE_FOCO - ficam)
  const entrar = campanhas
    .filter((c) => !c.emFoco && podeFicar(c))
    .sort(naOrdem)
    .slice(0, vagas)
    .map((c) => c.id)
  return { sair, entrar }
}

/**
 * Campanha da próxima abordagem entre as em foco que têm empresa pronta para sair: a que não foi a
 * da última abordagem. Se só uma tem fila, ela fica com tudo. `null` sem nenhuma.
 */
export function campanhaDaVez(
  comFilaPronta: readonly string[],
  ultimaAbordada: string | null,
): string | null {
  if (comFilaPronta.length === 0) return null
  return comFilaPronta.find((id) => id !== ultimaAbordada) ?? comFilaPronta[0]!
}
