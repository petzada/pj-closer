// Raio do ICP (RF9): do município central e da distância para a lista de municípios da base da
// Receita. A base não tem coordenadas (só nome e UF), então a proximidade vem do Google, pelo
// mesmo caminho do reabastecimento da fila (`shared/places/localidades.ts`): um Text Search acha o
// centro e um Nearby Search lista as cidades em volta (até 20, só da mesma UF). Os nomes voltam a
// código da Receita pelo nome e pela UF.
//
// São duas chamadas ao Google por raio: quem chama resolve uma vez (ao salvar o ICP ou a lista) e
// registra o custo na conta. O CEP não passa por aqui: vira município na tela (`/api/cidades/cep`)
// e nunca é gravado (herdado, R6.3c).
import type { D1Database } from '@cloudflare/workers-types'
import type { RegiaoDoIcp } from '../contratos/agentes'
import type { Coordenada } from '../contratos/reabastecimento'
import { municipioPorCodigo, municipioPorNomeEUf } from '../db/repos/receita/base'

export interface DependenciasDoRaio {
  /** Banco da Receita (`ambiente().RECEITA`), só leitura. */
  receita: D1Database
  /** `localizarCidade` de `shared/places/localidades.ts`, com a chave já posta. */
  localizarCidade: (cidade: string, uf: string) => Promise<{ centro: Coordenada } | null>
  /** `cidadesVizinhas` de `shared/places/localidades.ts`, com a chave já posta. */
  cidadesVizinhas: (centro: Coordenada, raioEmMetros: number, uf: string) => Promise<string[]>
}

/**
 * Os municípios da base dentro do raio, com o centro primeiro e sem repetir. Município central que
 * a base não conhece: lista vazia. O Google sem o centro: só o centro. Erro do Google
 * (`ErroDoMaps`) sobe para quem chamou.
 */
export async function municipiosNoRaio(
  raio: NonNullable<RegiaoDoIcp['raio']>,
  dependencias: DependenciasDoRaio,
): Promise<string[]> {
  const { receita } = dependencias
  const centro = await municipioPorCodigo(receita, raio.municipio)
  if (!centro) return []
  const noMapa = await dependencias.localizarCidade(centro.nome, centro.uf)
  if (!noMapa) return [centro.codigo]
  const nomes = await dependencias.cidadesVizinhas(noMapa.centro, raio.km * 1_000, centro.uf)
  const codigos = [centro.codigo]
  for (const nome of new Set(nomes)) {
    const achado = await municipioPorNomeEUf(receita, nome, centro.uf)
    if (achado && !codigos.includes(achado.codigo)) codigos.push(achado.codigo)
  }
  return codigos
}
