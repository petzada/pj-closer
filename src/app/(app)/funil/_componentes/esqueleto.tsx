import { cardVariants } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Esqueleto do quadro: seis colunas com alguns cartões em tela larga; no celular, as fichas de
 * estágio e uma lista, como a tela que vem depois (sem isso o carregamento piscava as colunas).
 */
export function EsqueletoDoQuadro() {
  return (
    <div role="status" aria-label="Carregando">
      <div className="grid gap-3 lg:hidden">
        <div className="flex gap-2 overflow-hidden">
          {Array.from({ length: 4 }, (_, ficha) => (
            <Skeleton key={ficha} className="h-11 w-28 shrink-0 rounded-full" />
          ))}
        </div>
        {Array.from({ length: 3 }, (_, cartao) => (
          <div
            key={cartao}
            className={cardVariants({ espaco: 'compacto', className: 'grid gap-2' })}
          >
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ))}
      </div>
      <div className="hidden gap-3 overflow-hidden pb-4 lg:flex">
        {Array.from({ length: 6 }, (_, coluna) => (
          <div
            key={coluna}
            className="bg-muted/50 grid w-[84vw] max-w-80 shrink-0 content-start gap-2.5 rounded-2xl border p-2.5 sm:w-72 2xl:w-auto 2xl:max-w-none 2xl:min-w-0 2xl:flex-1"
          >
            <Skeleton className="m-1.5 h-6 w-2/5" />
            {Array.from({ length: coluna < 3 ? 2 : 1 }, (_, cartao) => (
              <div
                key={cartao}
                className={cardVariants({ espaco: 'compacto', className: 'grid gap-2' })}
              >
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
