// Peças dos quadros da leitura do site (`design/telas/onboarding.html`, quadros 01 a 03, 09 e 10):
// a tela estreita com a marca e o passo ("1 de 7") à direita, o título e o cartão com "Editar".
import type { ReactNode } from 'react'

import { Logo } from '@/components/base/logo'
import { TITULO_EM_PERGUNTA, TelaCentral } from '@/components/base/tela-central'
import { Button } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { QUADROS_DO_ONBOARDING, type QuadroDoOnboarding } from '@shared/contratos/onboarding'

export function TelaDoPasso({
  quadro,
  children,
}: {
  quadro: QuadroDoOnboarding
  children: ReactNode
}) {
  const passo = QUADROS_DO_ONBOARDING.indexOf(quadro) + 1
  return (
    <TelaCentral
      semLink
      topo={
        <div className="flex w-full items-center justify-between gap-3">
          <Logo className="text-xl" />
          <span className="text-muted-foreground text-base">
            {passo} de {QUADROS_DO_ONBOARDING.length}
          </span>
        </div>
      }
      className="justify-start"
    >
      <div className="grid gap-6">{children}</div>
    </TelaCentral>
  )
}

export function TituloDoPasso({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return <h1 className={cn(TITULO_EM_PERGUNTA, className)}>{children}</h1>
}

/** Cartão do perfil gerado (quadro 03): título, "Editar" (ou "Pronto") e o conteúdo. */
export function CartaoDoPerfil({
  titulo,
  editando,
  aoAlternar,
  children,
}: {
  titulo: string
  editando: boolean
  aoAlternar(): void
  children: ReactNode
}) {
  return (
    <section className={cn(cardVariants(), 'grid gap-3')} aria-label={titulo}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{titulo}</h2>
        <Button variant="ghost" size="sm" onClick={aoAlternar} aria-expanded={editando}>
          {editando ? 'Pronto' : 'Editar'}
        </Button>
      </div>
      {children}
    </section>
  )
}
