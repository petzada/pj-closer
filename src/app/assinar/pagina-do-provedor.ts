'use client'

import { useEffect, useSyncExternalStore } from 'react'

// A página de pagamento do provedor (Woovi) abre sozinha, em outra aba, assim que o Pix é gerado:
// o QR code de verdade está lá. A nossa aba fica com o código e acompanha o pagamento.

/** Links que esta visita já tentou abrir: remontar a tela não abre a aba de novo. */
const tentados = new Map<string, boolean>()

/** Tenta abrir a aba. `false` quando o navegador barrou (a tela mostra o botão em destaque). */
function abrir(link: string): boolean {
  try {
    const aba = window.open(link, '_blank')
    if (!aba) return false
    // Sem `noopener` na chamada (com ele o retorno é sempre nulo e não dá para saber se abriu);
    // a página aberta não fica com acesso à nossa.
    aba.opener = null
    return true
  } catch {
    return false
  }
}

const ouvintes = new Set<() => void>()
function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte)
  return () => ouvintes.delete(ouvinte)
}

/**
 * Abre a página do provedor uma vez por link e diz se abriu. `null` enquanto não tentou ou quando
 * não há link (provedor não devolveu): a tela segue só com o código.
 */
export function usePaginaDoProvedor(link: string | null): boolean | null {
  useEffect(() => {
    if (!link || tentados.has(link)) return
    tentados.set(link, abrir(link))
    for (const ouvinte of ouvintes) ouvinte()
  }, [link])
  return useSyncExternalStore(
    assinar,
    () => (link ? (tentados.get(link) ?? null) : null),
    () => null,
  )
}

/** Só para os testes: esquece os links já tentados. */
export function esquecerPaginasAbertas(): void {
  tentados.clear()
}
