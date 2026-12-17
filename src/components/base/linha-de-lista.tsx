import type { ComponentProps, ComponentType, ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRightIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/** Um ícone do `lucide-react`, ou outro componente que aceite `className`. */
type Icone = ComponentType<{ className?: string; 'aria-hidden'?: 'true' }>

const CLASSES_DA_LINHA =
  'hover:bg-muted active:bg-muted focus-visible:ring-ring flex min-h-14 w-full cursor-pointer items-center gap-3.5 rounded-lg px-3 py-1.5 text-left text-base outline-none focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-60'

function Miolo({
  icone: Icone,
  titulo,
  estado,
  perigo,
  seta,
}: {
  icone: Icone
  titulo: ReactNode
  estado?: ReactNode
  perigo: boolean
  seta: boolean
}) {
  return (
    <>
      <span
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-full',
          perigo ? 'bg-perigo-claro' : 'bg-pedra',
        )}
      >
        <Icone aria-hidden="true" className="size-5" />
      </span>
      <span className="min-w-0 flex-1 font-semibold">{titulo}</span>
      {estado ? <span className="text-muted-foreground shrink-0">{estado}</span> : null}
      {seta ? (
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      ) : null}
    </>
  )
}

interface PropsDaLinha {
  icone: Icone
  titulo: ReactNode
  /** O estado atual, à direita ("Ativa", "Seg a sex", a situação do número). */
  estado?: ReactNode
  /** Em vermelho: a linha de sair ou de uma ação sem volta. Sai sem a seta. */
  perigo?: boolean
  className?: string
}

/**
 * Linha de lista sem cartão: ícone numa bolinha de pedra, o nome, o estado atual e a seta. É a
 * linha da folha "Mais" e das listas de seções (Conta). Entre uma linha e outra vai o `<Fio />`.
 *
 * Com `href` é um link; sem ele, um botão (`onClick`).
 */
export function LinhaDeLista({
  icone,
  titulo,
  estado,
  perigo = false,
  className,
  ...props
}: PropsDaLinha &
  (
    | ({ href: string } & Omit<ComponentProps<typeof Link>, 'href' | 'className' | 'children'>)
    | ({ href?: undefined } & Omit<ComponentProps<'button'>, 'className' | 'children'>)
  )) {
  const classes = cn(CLASSES_DA_LINHA, perigo && 'text-perigo hover:bg-perigo-claro/60', className)
  const miolo = (
    <Miolo icone={icone} titulo={titulo} estado={estado} perigo={perigo} seta={!perigo} />
  )

  if (props.href !== undefined) {
    return (
      <Link data-slot="linha-de-lista" className={classes} {...props}>
        {miolo}
      </Link>
    )
  }
  return (
    <button type="button" data-slot="linha-de-lista" className={classes} {...props}>
      {miolo}
    </button>
  )
}

/**
 * O fio entre as linhas: 1 px, recuado, sem tocar as laterais. `afastado` abre mais espaço em
 * volta (antes de "Sair da conta" na folha "Mais").
 */
export function Fio({ afastado = false, className }: { afastado?: boolean; className?: string }) {
  return (
    <div
      role="separator"
      data-slot="fio"
      className={cn('bg-border mx-3 h-px', afastado && 'my-2', className)}
    />
  )
}
