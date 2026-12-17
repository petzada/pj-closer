import type { ReactNode } from 'react'

/**
 * Passo numerado: o número numa bolinha de pedra, o que fazer em negrito e a explicação em texto
 * de apoio. Vai dentro de uma `<ol className="grid gap-3">`. Usado só nos passos do Pix Automático
 * em `/assinar` (a tela Entrar nova não usa mais).
 */
export function PassoNumerado({
  numero,
  titulo,
  children,
}: {
  numero: number
  titulo?: ReactNode
  children?: ReactNode
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className="bg-pedra grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold"
      >
        {numero}
      </span>
      <div className="min-w-0 pt-0.5">
        {titulo ? <p className="font-semibold">{titulo}</p> : null}
        {children ? <p className="text-muted-foreground">{children}</p> : null}
      </div>
    </li>
  )
}
