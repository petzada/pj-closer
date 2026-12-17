import { cn } from '@/lib/utils'

/** Bloco de carregamento na cor pedra. Dê a ele o tamanho e o canto do bloco que vai chegar. */
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('bg-pedra animate-pulse rounded-md', className)}
      {...props}
    />
  )
}

export { Skeleton }
