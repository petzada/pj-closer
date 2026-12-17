import { cardVariants } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/** O esqueleto de um cartão de conversa: a bolinha, as duas linhas e a hora. */
function CartaoEmEsqueleto({ largura }: { largura: string }) {
  return (
    <div className={cardVariants({ espaco: 'compacto', className: 'flex items-center gap-3' })}>
      <Skeleton className="size-11 shrink-0 rounded-full" />
      <div className="grid min-w-0 flex-1 gap-2">
        <Skeleton className={cn('h-4', largura)} />
        <Skeleton className="h-3.5 w-1/2" />
      </div>
      <Skeleton className="h-3.5 w-9 shrink-0" />
    </div>
  )
}

/** Esqueleto das seções da lista: um título e os cartões, no tamanho dos de verdade. */
export function EsqueletoDasSecoes() {
  return (
    <div role="status" aria-label="Carregando" className="grid gap-4">
      <div className="grid gap-2">
        <Skeleton className="mb-1 h-[1.375rem] w-36" />
        <CartaoEmEsqueleto largura="w-4/5" />
        <CartaoEmEsqueleto largura="w-3/5" />
        <CartaoEmEsqueleto largura="w-2/3" />
      </div>
      <div className="grid gap-2">
        <Skeleton className="mb-1 h-[1.375rem] w-44" />
        <CartaoEmEsqueleto largura="w-3/4" />
        <CartaoEmEsqueleto largura="w-1/2" />
      </div>
    </div>
  )
}

/** As classes da coluna da lista, iguais na tela pronta e no esqueleto. */
export const COLUNA_DA_LISTA = 'md:w-[24rem] md:shrink-0 md:border-r xl:w-[27rem]'

/** Esqueleto da tela de conversas, do mesmo tamanho da tela pronta. */
export function EsqueletoDaCaixa() {
  return (
    <div className="flex h-[calc(100dvh-4rem-5rem-env(safe-area-inset-bottom))] lg:h-dvh">
      <div className={cn('w-full overflow-hidden px-4.5 py-5', COLUNA_DA_LISTA)}>
        <Skeleton className="mb-4 h-8 w-40" />
        <EsqueletoDasSecoes />
      </div>
      <div className="hidden flex-1 md:block" />
    </div>
  )
}
