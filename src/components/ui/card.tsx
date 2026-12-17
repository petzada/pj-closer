import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

/*
 * A moldura do cartão, uma por papel. Use `cardVariants` em qualquer elemento (`li`, `section`,
 * `Link`, `label`) em vez de montar `rounded-* border p-*` à mão.
 *
 * - `padrao`: o cartão. Branco, canto de 20 px e contorno fino de 1 px, sem sombra.
 * - `clicavel`: o cartão inteiro é um `Link` ou `button`. Ao passar o mouse só o contorno escurece;
 *   pressionado, o fundo vira pedra; no teclado, anel cheio.
 * - `selecionavel`: o cartão é um `label` com caixa de marcar ou opção dentro. Escolhido fica com
 *   contorno petróleo (sozinho, pelo campo de dentro, ou com `marcado`).
 * - `plano`: bloco discreto dentro de outro cartão ou de uma janela. Pedra, sem contorno.
 */
const MARCADO = 'border-petroleo ring-petroleo ring-1'

const variantes = cva('text-card-foreground rounded-xl text-base', {
  variants: {
    variante: {
      padrao: 'bg-card border',
      clicavel:
        'bg-card hover:border-input active:border-input active:bg-muted focus-visible:ring-ring cursor-pointer border no-underline outline-none focus-visible:ring-2',
      selecionavel:
        'bg-card has-checked:border-petroleo has-checked:ring-petroleo active:bg-muted has-focus-visible:ring-ring cursor-pointer border has-checked:ring-1 has-focus-visible:ring-2 has-focus-visible:ring-offset-2',
      plano: 'bg-muted',
    },
    espaco: {
      padrao: 'p-4 sm:p-5',
      compacto: 'p-3.5',
      nenhum: '',
    },
    marcado: {
      true: MARCADO,
      false: '',
    },
  },
  defaultVariants: { variante: 'padrao', espaco: 'padrao', marcado: false },
})

type PropsDaMoldura = VariantProps<typeof variantes>

/** Classes da moldura do cartão, com os conflitos do Tailwind já resolvidos (como `buttonVariants`). */
function cardVariants({
  className,
  ...props
}: PropsDaMoldura & { className?: string } = {}): string {
  return cn(variantes(props), className)
}

/**
 * Cartão com partes (`CardHeader`, `CardContent`, `CardFooter`): o espaço lateral vem das partes.
 * Para um cartão de conteúdo livre, use `cardVariants()` direto no elemento.
 */
function Card({
  className,
  size = 'default',
  ...props
}: React.ComponentProps<'div'> & { size?: 'default' | 'sm' }) {
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(
        cardVariants({ espaco: 'nenhum' }),
        'group/card flex flex-col gap-4 overflow-hidden py-4 has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:gap-3 data-[size=sm]:py-3 data-[size=sm]:has-data-[slot=card-footer]:pb-0 sm:py-5 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl',
        className,
      )}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        'group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-4 group-data-[size=sm]/card:px-3 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] sm:px-5 [.border-b]:pb-4 group-data-[size=sm]/card:[.border-b]:pb-3',
        className,
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        'text-lg leading-snug font-bold group-data-[size=sm]/card:text-base',
        className,
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-description"
      className={cn('text-muted-foreground text-base', className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-action"
      className={cn('col-start-2 row-span-2 row-start-1 self-start justify-self-end', className)}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-content"
      className={cn('px-4 group-data-[size=sm]/card:px-3 sm:px-5', className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        'bg-muted/50 flex items-center rounded-b-xl border-t px-4 py-4 group-data-[size=sm]/card:p-3 sm:px-5',
        className,
      )}
      {...props}
    />
  )
}

export {
  Card,
  cardVariants,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
