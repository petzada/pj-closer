import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeftIcon } from 'lucide-react'

import { Logo } from '@/components/base/logo'
import { cn } from '@/lib/utils'

/** Pergunta em letra grande (28 px / 800): o título das telas de entrar, assinar e do onboarding. */
export const TITULO_EM_PERGUNTA =
  'text-[1.75rem] leading-[1.15] font-extrabold tracking-[-0.025em] text-balance'

/**
 * Tela avulsa, fora da casca: uma coluna estreita com a marca em cima, o conteúdo e, se houver, a
 * ação embaixo. Para entrar, assinar e páginas de recado (não encontrada, erro geral, termos).
 *
 * - `topo` troca a marca pelo cabeçalho de um passo (`TopoComVolta`).
 * - `pe` é a ação principal: no celular fica no pé da tela, à vista; em tela larga, logo abaixo
 *   do conteúdo. Nada flutua: o pé faz parte da página.
 */
export function TelaCentral({
  className,
  semLink = false,
  topo,
  pe,
  children,
}: {
  className?: string
  /** A marca sem link (pagamento): um toque sem querer não tira a pessoa da tela. */
  semLink?: boolean
  topo?: ReactNode
  pe?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col sm:py-6">
      <header className="flex min-h-15 items-center px-4.5 pt-4">
        {topo ??
          (semLink ? (
            <span className="inline-flex h-11 items-center">
              <Logo className="text-xl" />
            </span>
          ) : (
            <Link
              href="/"
              aria-label="PJ Closer: página inicial"
              className="focus-visible:ring-ring inline-flex h-11 items-center rounded-lg outline-none focus-visible:ring-2"
            >
              <Logo className="text-xl" />
            </Link>
          ))}
      </header>
      <main
        className={cn(
          'flex w-full flex-1 flex-col justify-center px-4.5 pt-3.5',
          pe ? 'pb-4.5 sm:flex-none' : 'pb-[calc(1.125rem+env(safe-area-inset-bottom))]',
          className,
        )}
      >
        {children}
      </main>
      {pe ? (
        <div className="mt-auto flex flex-col gap-2 px-4.5 pt-3 pb-[calc(1.125rem+env(safe-area-inset-bottom))] sm:mt-2">
          {pe}
        </div>
      ) : null}
    </div>
  )
}

const VOLTA =
  'active:bg-muted focus-visible:ring-ring -ml-3 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2'

/**
 * Cabeçalho de um passo da `TelaCentral`: voltar de 44 px e o nome do passo. Com `href` o voltar é
 * link; com `aoVoltar`, botão; sem nenhum dos dois, só o nome. `comoTitulo` faz do nome o `h1` da
 * tela (quando o conteúdo não tem título próprio).
 */
export function TopoComVolta({
  titulo,
  href,
  aoVoltar,
  rotuloDoVoltar = 'Voltar',
  comoTitulo = false,
}: {
  titulo: ReactNode
  href?: string
  aoVoltar?: () => void
  rotuloDoVoltar?: string
  comoTitulo?: boolean
}) {
  const Nome = comoTitulo ? 'h1' : 'p'
  const seta = <ChevronLeftIcon aria-hidden="true" className="size-6" />
  return (
    <div className="flex min-h-11 min-w-0 items-center gap-1">
      {href ? (
        <Link href={href} aria-label={rotuloDoVoltar} className={VOLTA}>
          {seta}
        </Link>
      ) : aoVoltar ? (
        <button type="button" onClick={aoVoltar} aria-label={rotuloDoVoltar} className={VOLTA}>
          {seta}
        </button>
      ) : null}
      <Nome className="min-w-0 text-lg leading-tight font-bold tracking-normal">{titulo}</Nome>
    </div>
  )
}
