'use client'

import * as React from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { XIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

const CLASSES_DO_FUNDO =
  'bg-foreground/45 fixed inset-0 z-50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0'

// No celular a janela sobe de baixo, colada na borda, com os cantos de 26 px da folha; em tela
// maior fica no centro. Sem sombra: o véu escuro já a separa da tela.
const CLASSES_DA_JANELA =
  'bg-popover text-popover-foreground fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] w-full flex-col gap-4 overflow-y-auto rounded-t-2xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] transition duration-200 outline-none data-ending-style:opacity-0 data-starting-style:opacity-0 sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:pb-6'

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & { showCloseButton?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop data-slot="dialog-overlay" className={CLASSES_DO_FUNDO} />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(CLASSES_DA_JANELA, className)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            // Fica no fim do HTML (ordem do foco), mas `order-first` + `sticky` o mantêm no canto de
            // cima enquanto a janela rola. As margens negativas anulam a altura dele e o `gap-4`.
            render={
              <Button
                variant="ghost"
                size="icon"
                className="bg-popover/90 sticky top-3 z-10 order-first -mt-3 -mr-3 -mb-12 self-end"
              />
            }
          >
            <XIcon />
            <span className="sr-only">Fechar</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 pr-10', className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      // No celular o rodapé gruda no fundo da folha: os botões ficam à vista em folha longa.
      // O `bottom` negativo desconta o respiro de baixo da folha: com `bottom-0` o navegador segura o
      // rodapé acima desse respiro e ele cobre o fim do texto, mesmo em folha que não rola.
      className={cn(
        'max-sm:bg-popover flex flex-col-reverse gap-3 max-sm:sticky max-sm:-bottom-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:-mx-6 max-sm:-mb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:border-t max-sm:px-6 max-sm:pt-3 max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:gap-2',
        className,
      )}
      {...props}
    />
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-xl leading-snug font-bold', className)}
      {...props}
    />
  )
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-muted-foreground text-base', className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  CLASSES_DO_FUNDO,
  CLASSES_DA_JANELA,
}
