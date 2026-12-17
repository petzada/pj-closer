// As duas abas de Buscar (`design/telas/clientes-atuais.html`, quadro 05): buscar empresas e os
// clientes atuais, que nunca são abordados.
import Link from 'next/link'
import { badgeVariants } from '@/components/ui/badge'

const ABAS = [
  { href: '/buscar', rotulo: 'Buscar empresas' },
  { href: '/buscar/clientes-atuais', rotulo: 'Clientes atuais' },
] as const

export function AbasDaBusca({ atual }: { atual: (typeof ABAS)[number]['href'] }) {
  return (
    <nav aria-label="Buscar" className="mb-4 flex flex-wrap gap-2">
      {ABAS.map(({ href, rotulo }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === atual ? 'page' : undefined}
          className={badgeVariants({
            variant: 'contorno',
            className:
              'aria-[current=page]:bg-foreground aria-[current=page]:text-background min-h-11 px-4 text-base no-underline',
          })}
        >
          {rotulo}
        </Link>
      ))}
    </nav>
  )
}
