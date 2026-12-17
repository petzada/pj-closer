'use client'

import { useCallback, useMemo } from 'react'
import useSWRInfinite from 'swr/infinite'

import { useUltimaAtualizacao } from '@/components/base/dado-desatualizado'

import type { FiltroDaLista } from '../endereco'
import type { ItemDeConversa, RespostaDaLista } from '../tipos'
import { buscar, urlDaLista } from './cliente'

/** A lista se atualiza mais devagar que a conversa aberta. */
const INTERVALO_DA_LISTA_MS = 15_000

export interface ListaCarregada {
  conversas: ItemDeConversa[]
  /** Quantas conversas esperam o usuário, pela conta do servidor; `null` antes da primeira resposta. */
  esperamVoce: number | null
  /** Com filtro de vendedor: quantas esperam você nos outros vendedores. */
  esperamEmOutros: number
  /** Ainda não chegou nada (primeira carga). */
  carregando: boolean
  /** A última tentativa de atualizar falhou. */
  erro: boolean
  /** Quando a lista se atualizou pela última vez (ms). */
  ultimaEm: number | null
  temMais: boolean
  carregandoMais: boolean
  carregarMais: () => void
  atualizar: () => void
}

/**
 * Uma lista de conversas paginada, que se atualiza sozinha. `filtro` nulo desliga a lista (a tela
 * agrupada usa duas, as telas filtradas usam uma).
 */
export function useListaDeConversas(
  filtro: FiltroDaLista | null,
  /** Só as conversas deste vendedor. `null`: todos. */
  vendedor: string | null = null,
): ListaCarregada {
  const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
  const { data, error, size, setSize, isLoading, isValidating, mutate } =
    useSWRInfinite<RespostaDaLista>(
      (indice, anterior: RespostaDaLista | null) => {
        if (!filtro) return null
        if (indice === 0) return urlDaLista(filtro, null, vendedor)
        if (!anterior || anterior.proxima === null) return null
        return urlDaLista(filtro, anterior.proxima, vendedor)
      },
      buscar,
      { refreshInterval: INTERVALO_DA_LISTA_MS, onSuccess: marcarAtualizacao },
    )

  const conversas = useMemo(() => {
    // Uma conversa que subiu de posição entre duas páginas aparece uma vez só.
    const vistas = new Set<string>()
    return (data ?? [])
      .flatMap((pagina) => pagina.conversas)
      .filter((conversa) => (vistas.has(conversa.id) ? false : (vistas.add(conversa.id), true)))
  }, [data])
  const ultima = data?.[data.length - 1]
  const atualizar = useCallback(() => void mutate(), [mutate])
  const carregarMais = useCallback(() => void setSize((atual) => atual + 1), [setSize])

  return {
    conversas,
    esperamVoce: data?.[0]?.precisaDeVoce ?? null,
    esperamEmOutros: data?.[0]?.precisaEmOutros ?? 0,
    carregando: !!filtro && isLoading && !data,
    erro: !!error,
    ultimaEm,
    temMais: !!ultima && ultima.proxima !== null,
    carregandoMais: isValidating && size > (data?.length ?? 0),
    carregarMais,
    atualizar,
  }
}
