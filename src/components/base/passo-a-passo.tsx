import type { ReactNode } from 'react'

import { Logo } from '@/components/base/logo'
import { cn } from '@/lib/utils'

/**
 * Tela de "passo a passo": uma pergunta ou tarefa por vez, com o progresso sempre à vista.
 * É o layout do onboarding (fora da casca, sem navegação, para o usuário não se perder).
 *
 *   <PassoAPasso
 *     passos={['Aviso', 'Sua oferta', 'Estilo', 'Seu número', 'Primeira busca']}
 *     atual={1}
 *     titulo="O que você vende?"
 *     descricao="Responda do seu jeito. Depois a gente organiza o texto para você revisar."
 *     acoes={<>
 *       <Button variant="outline">Voltar</Button>
 *       <Button>Continuar</Button>
 *     </>}
 *   >
 *     ...campos...
 *   </PassoAPasso>
 *
 * `atual` começa em 0. Em `acoes`, o botão de avançar vem por último (fica à direita na tela
 * grande e em cima no celular). `topo` é um espaço à direita da marca (ex.: "Sair").
 */
export function PassoAPasso({
  passos,
  atual,
  titulo,
  descricao,
  acoes,
  topo,
  className,
  children,
}: {
  passos: string[]
  atual: number
  titulo: ReactNode
  descricao?: ReactNode
  acoes?: ReactNode
  topo?: ReactNode
  className?: string
  children: ReactNode
}) {
  const total = passos.length
  const indice = Math.min(Math.max(atual, 0), total - 1)

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-5 sm:px-6">
        <Logo className="text-[1.35rem]" />
        {topo}
      </header>

      <main className={cn('mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 sm:px-6', className)}>
        <div className="mt-6">
          <p className="text-muted-foreground text-base font-semibold">
            {total > 1 ? (
              <>
                Passo {indice + 1} de {total}
                <span className="text-foreground">: {passos[indice]}</span>
              </>
            ) : (
              <span className="text-foreground">{passos[indice]}</span>
            )}
          </p>
          {/* Com um passo só não há progresso para mostrar. */}
          <ol
            aria-label="Progresso"
            hidden={total <= 1}
            className="mt-2.5 grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
          >
            {passos.map((passo, i) => (
              <li
                key={passo}
                aria-current={i === indice ? 'step' : undefined}
                className={cn(
                  'h-2 rounded-full',
                  i < indice && 'bg-ouro-escuro',
                  i === indice && 'bg-ouro',
                  i > indice && 'bg-border',
                )}
              >
                <span className="sr-only">
                  {passo}
                  {i < indice ? ' (feito)' : i === indice ? ' (você está aqui)' : ''}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-8 flex-1 pb-8">
          <h1>{titulo}</h1>
          {descricao ? (
            <p className="text-muted-foreground mt-2 text-lg leading-snug">{descricao}</p>
          ) : null}
          <div className="mt-6">{children}</div>
        </div>
      </main>

      {acoes ? (
        <footer className="bg-background/95 sticky bottom-0 border-t backdrop-blur">
          <div className="mx-auto flex w-full max-w-2xl flex-col-reverse gap-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:px-6">
            {acoes}
          </div>
        </footer>
      ) : null}
    </div>
  )
}
