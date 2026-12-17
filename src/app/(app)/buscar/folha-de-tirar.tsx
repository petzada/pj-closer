'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

/**
 * Folha "Tirar algumas" do resultado de uma busca (DESIGN.md, enquete 10): a lista das empresas,
 * todas marcadas, para desmarcar quem não deve ser abordada. O que se desmarca vale na hora; o
 * botão só fecha a folha e a tela volta com o número atualizado.
 */
export function FolhaDeTirar({
  aberta,
  aoMudar,
  marcadas,
  titulo = 'Tirar algumas',
  descricao = 'Desmarque quem você não quer abordar.',
  children,
}: {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  /** Quantas empresas continuam marcadas. */
  marcadas: number
  /** A busca do Google usa a folha também para marcar de volta, acertar o nome e excluir. */
  titulo?: string
  descricao?: string
  children: ReactNode
}) {
  return (
    <Sheet open={aberta} onOpenChange={aoMudar}>
      <SheetContent side="bottom" showCloseButton={false} className="gap-3 px-4.5">
        <SheetTitle className="mt-2">{titulo}</SheetTitle>
        <SheetDescription>{descricao}</SheetDescription>
        {/* Só a lista rola. Antes a folha inteira rolava e a lista, encolhida pelo flex, vazava
            da própria caixa: o botão "grudado" ficava no meio das empresas. */}
        <div className="-mx-4.5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5">
          {children}
        </div>
        {/* O botão fica fixo no fundo da folha, fora da área que rola. */}
        <div className="bg-popover -mx-4.5 shrink-0 border-t px-4.5 py-3">
          <Button className="w-full" onClick={() => aoMudar(false)}>
            {marcadas === 0
              ? 'Ficar sem nenhuma'
              : marcadas === 1
                ? 'Ficar com 1 empresa'
                : `Ficar com ${marcadas} empresas`}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
