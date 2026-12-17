'use client'

import { useEffect, useState } from 'react'

/** Relógio da tela: faz "há 5 min" andar sem recarregar nada. */
export function useAgora(intervaloMs = 30_000): number {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const relogio = setInterval(() => setAgora(Date.now()), intervaloMs)
    return () => clearInterval(relogio)
  }, [intervaloMs])
  return agora
}
