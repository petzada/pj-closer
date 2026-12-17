'use client'

import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'

/**
 * A folha inferior de uma seção da Conta: sobe de baixo com o título, uma frase de apoio e o
 * conteúdo (o formulário daquela seção). Fecha tocando fora, com Esc, ou pelo botão do fim: o
 * formulário traz o seu ("Fechar sem salvar", em `AcoesDaFolha`); a folha que só mostra passa
 * `comFechar`.
 */
export function Folha({
  aberta,
  aoFechar,
  titulo,
  descricao,
  comFechar = false,
  children,
}: {
  aberta: boolean
  aoFechar: () => void
  titulo: string
  descricao?: ReactNode
  comFechar?: boolean
  children: ReactNode
}) {
  return (
    <Sheet
      open={aberta}
      onOpenChange={(abrir) => {
        if (!abrir) aoFechar()
      }}
    >
      <SheetContent side="bottom" showCloseButton={false}>
        <div className="grid gap-4 px-4.5 pt-1 pb-4">
          <div className="grid gap-1">
            <SheetTitle>{titulo}</SheetTitle>
            {descricao ? <SheetDescription>{descricao}</SheetDescription> : null}
          </div>
          {children}
          {comFechar ? (
            <Button variant="secondary" onClick={aoFechar}>
              Fechar
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Um dado da seção: o nome em cima e o valor embaixo. */
export function Dado({ nome, children }: { nome: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{nome}</dt>
      <dd className="mt-0.5 font-semibold wrap-anywhere">{children}</dd>
    </div>
  )
}

/** Os botões de um formulário da conta: salvar (a ação principal) em cima, desistir embaixo. */
export function AcoesDaFolha({
  aoFechar,
  children,
}: {
  aoFechar: () => void
  children: ReactNode
}) {
  return (
    <div className="grid gap-2 sm:flex sm:flex-row-reverse sm:justify-start">
      {children}
      <Button type="button" variant="secondary" onClick={aoFechar}>
        Fechar sem salvar
      </Button>
    </div>
  )
}
