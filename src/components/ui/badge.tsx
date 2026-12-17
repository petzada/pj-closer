import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex h-7 w-fit shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        neutro: 'bg-muted text-foreground',
        ouro: 'bg-ouro text-ouro-tinta',
        sucesso: 'bg-sucesso-claro text-sucesso',
        atencao: 'bg-atencao-claro text-atencao',
        perigo: 'bg-perigo-claro text-perigo',
        contorno: 'border-input text-foreground border',
        // Pílula com número. Neutro por padrão; ouro para o que espera o usuário (não lidas);
        // "ligado" acompanha a tinta escura da ficha ou filtro ligado em que está.
        contador: 'bg-muted text-foreground',
        'contador-ouro': 'bg-ouro text-ouro-tinta',
        'contador-ligado': 'bg-background/20 text-background',
      },
    },
    defaultVariants: { variant: 'neutro' },
  },
)

const FORMA_DO_CONTADOR = 'h-6 min-w-6 justify-center px-2 font-extrabold tabular-nums'

/** Selo em pílula: estágio do funil, quem está falando (bot ou você), situação de uma campanha. */
function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(
        badgeVariants({ variant }),
        variant?.startsWith('contador') && FORMA_DO_CONTADOR,
        className,
      )}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
