import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

const LARGURAS = {
  /** Leitura e formulários (guias, conta, um formulário só). */
  estreita: 'max-w-2xl',
  /** O padrão: listas, painéis. */
  normal: 'max-w-5xl',
  /** Telas com muitas colunas (quadro do funil, tabelas). */
  larga: 'max-w-[96rem]',
  /** Ocupa tudo, sem margem: a tela cuida do próprio espaço (caixa de conversas). */
  cheia: '',
} as const

/**
 * O <main> de toda tela: dá a largura e as margens padrão. Toda página começa por ele.
 *
 *   <Pagina>
 *     <CabecalhoDePagina titulo="Campanhas" descricao="..." />
 *     ...
 *   </Pagina>
 */
export function Pagina({
  largura = 'normal',
  className,
  children,
}: {
  largura?: keyof typeof LARGURAS
  className?: string
  children: ReactNode
}) {
  return (
    <main
      data-largura={largura}
      className={cn(
        'mx-auto w-full',
        // Margem lateral de 18 px no celular.
        largura === 'cheia' ? 'max-w-none' : 'px-4.5 py-5 sm:px-6 lg:px-10 lg:py-8',
        LARGURAS[largura],
        className,
      )}
    >
      {children}
    </main>
  )
}

/**
 * Título da tela (o único <h1>), uma frase que explica para que ela serve e, se houver, a ação
 * principal à direita. `voltar` mostra um link de retorno acima do título, para telas de detalhe.
 */
export function CabecalhoDePagina({
  titulo,
  descricao,
  acoes,
  voltar,
  className,
}: {
  titulo: ReactNode
  descricao?: ReactNode
  acoes?: ReactNode
  voltar?: { href: string; rotulo: string }
  className?: string
}) {
  return (
    <header
      className={cn(
        'mb-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between lg:mb-6',
        className,
      )}
    >
      <div className="min-w-0">
        {voltar ? (
          <Link
            href={voltar.href}
            className="text-muted-foreground hover:text-foreground active:text-foreground focus-visible:ring-ring mb-1 -ml-1 inline-flex h-11 items-center gap-1.5 rounded-md px-1 text-base font-medium outline-none focus-visible:ring-2"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
            {voltar.rotulo}
          </Link>
        ) : null}
        <h1>{titulo}</h1>
        {descricao ? (
          <p className="text-muted-foreground mt-1.5 max-w-prose text-base leading-snug">
            {descricao}
          </p>
        ) : null}
      </div>
      {acoes ? <div className="flex shrink-0 flex-wrap items-center gap-2">{acoes}</div> : null}
    </header>
  )
}

/** Bloco de uma tela com subtítulo (<h2>) opcional. Separa assuntos sem precisar de cartão. */
export function Secao({
  titulo,
  descricao,
  acoes,
  className,
  children,
}: {
  titulo?: ReactNode
  descricao?: ReactNode
  acoes?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('mt-6 first:mt-0', className)}>
      {titulo || acoes ? (
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            {titulo ? <h2>{titulo}</h2> : null}
            {descricao ? <p className="text-muted-foreground mt-0.5">{descricao}</p> : null}
          </div>
          {acoes ? <div className="flex flex-wrap items-center gap-2">{acoes}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}
