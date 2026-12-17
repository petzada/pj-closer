'use client'

import { useCallback, useState } from 'react'
import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'

/**
 * A hora da última atualização que deu certo, para as telas que se atualizam sozinhas. O segundo
 * item vai no `onSuccess` do swr:
 *
 *   const [ultimaEm, marcarAtualizacao] = useUltimaAtualizacao()
 *   const { data, error } = useSWR(url, buscar, { refreshInterval, onSuccess: marcarAtualizacao })
 *   ...
 *   <DadoDesatualizado falhou={!!error} temDado={!!data} ultimaEm={ultimaEm} />
 *
 * `jaVeioComDado`: a tela abriu com o dado montado pelo servidor, que conta como a primeira
 * atualização (a hora é a de quando a tela abriu).
 */
export function useUltimaAtualizacao(jaVeioComDado = false) {
  const [ultimaEm, setUltimaEm] = useState<number | null>(() => (jaVeioComDado ? Date.now() : null))
  const marcar = useCallback(() => setUltimaEm(Date.now()), [])
  return [ultimaEm, marcar] as const
}

/** "Sem conexão, mostrando o de 14:05" (hora no fuso do navegador). */
export function textoDoDadoDesatualizado(ultimaEm: number | null): string {
  if (ultimaEm === null) return 'Sem conexão, mostrando o que já tinha carregado'
  const hora = new Date(ultimaEm).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return `Sem conexão, mostrando o de ${hora}`
}

/**
 * Faixa de aviso no topo de uma lista que se atualiza sozinha: a última atualização falhou e o que
 * está na tela é o que chegou antes. Some quando a próxima atualização dá certo. Sem dado nenhum
 * (o primeiro carregamento falhou) não aparece: aí vale o `EstadoDeErro` da tela.
 */
export function DadoDesatualizado({
  falhou,
  temDado,
  ultimaEm,
  colada = false,
  className,
}: {
  /** A última tentativa de atualizar deu erro. */
  falhou: boolean
  /** Já há dado na tela. */
  temDado: boolean
  /** Quando a última atualização deu certo (ms); `null` se a tela não sabe. */
  ultimaEm: number | null
  /** Colada embaixo do cabeçalho (primeiro elemento da tela), em vez de dentro do conteúdo. */
  colada?: boolean
  className?: string
}) {
  if (!falhou || !temDado) return null
  return (
    <FaixaDeAviso colada={colada} data-slot="dado-desatualizado" className={className}>
      {textoDoDadoDesatualizado(ultimaEm)}
    </FaixaDeAviso>
  )
}
