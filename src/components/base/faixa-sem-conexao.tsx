'use client'

import { useEffect, useRef, useState } from 'react'

import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'

function hora(ms: number) {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Faixa da casca para quando o aparelho fica sem internet: "Sem conexão, mostrando o de 14:05".
 * A hora é a da última vez em que a tela esteve em dia (a carga, ou o instante em que a conexão
 * caiu). Some sozinha quando a conexão volta. Vale para toda tela da área logada; a lista que se
 * atualiza sozinha tem a sua (`DadoDesatualizado`).
 */
export function FaixaSemConexao() {
  const emDiaAte = useRef(0)
  const [desde, setDesde] = useState<number | null>(null)

  useEffect(() => {
    emDiaAte.current = Date.now()
    const caiu = () => setDesde(emDiaAte.current)
    const voltou = () => {
      emDiaAte.current = Date.now()
      setDesde(null)
    }
    if (!navigator.onLine) caiu()
    window.addEventListener('offline', caiu)
    window.addEventListener('online', voltou)
    return () => {
      window.removeEventListener('offline', caiu)
      window.removeEventListener('online', voltou)
    }
  }, [])

  if (desde === null) return null
  return (
    <FaixaDeAviso data-slot="faixa-sem-conexao">
      Sem conexão, mostrando o de {hora(desde)}
    </FaixaDeAviso>
  )
}
