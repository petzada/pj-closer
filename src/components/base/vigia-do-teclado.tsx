'use client'

import { useEffect } from 'react'

/** Quanto a área visível precisa encolher (px) para ser o teclado, e não a barra do navegador. */
const FOLGA = 150

/**
 * Diz ao CSS se o teclado do celular está na tela: grava `data-teclado="aberto"` ou `"fechado"` no
 * `<html>`, medindo a área visível (`visualViewport`). É o que a variante `teclado-aberto:` lê; sem
 * este componente (ou sem `visualViewport`), ela cai no foco de um campo de texto.
 *
 * Medir é melhor que o foco: fechar o teclado pelo "voltar" do Android mantém o foco no campo, e um
 * campo com foco automático não abre teclado no iOS.
 */
export function VigiaDoTeclado() {
  useEffect(() => {
    const area = window.visualViewport
    if (!area || !window.matchMedia('(pointer: coarse)').matches) return
    const raiz = document.documentElement
    const medir = () => {
      raiz.dataset.teclado = window.innerHeight - area.height > FOLGA ? 'aberto' : 'fechado'
    }
    medir()
    area.addEventListener('resize', medir)
    return () => {
      area.removeEventListener('resize', medir)
      delete raiz.dataset.teclado
    }
  }, [])
  return null
}
