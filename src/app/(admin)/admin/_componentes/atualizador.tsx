'use client'

// Relê a tela do servidor a cada `intervalo` só com a aba visível, e de novo assim que ela volta
// (a fila "Para fazer" se atualiza sozinha a cada minuto). Sem conexão, a faixa amarela da casca
// diz de que hora é o que está na tela.
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

import { Button } from '@/components/ui/button'

export function Atualizador({ intervalo }: { intervalo: number }) {
  const router = useRouter()
  useEffect(() => {
    const reler = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) router.refresh()
    }
    const relogio = window.setInterval(reler, intervalo)
    document.addEventListener('visibilitychange', reler)
    return () => {
      window.clearInterval(relogio)
      document.removeEventListener('visibilitychange', reler)
    }
  }, [intervalo, router])
  return null
}

/** "Tentar de novo" do recado de erro: relê a tela. */
export function TentarDeNovo() {
  const router = useRouter()
  return (
    <Button
      variant="branco"
      className="border-border h-11 border px-[18px]"
      onClick={() => router.refresh()}
    >
      Tentar de novo
    </Button>
  )
}
