import type { ReactNode } from 'react'
import { CheckIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * Indicador das etapas de uma busca (mockups 02 a 04, 07 e 08). O nó final ("Resultado", com
 * borda tracejada) entra sozinho depois das etapas. No celular só a etapa atual mostra o nome.
 *
 *   <IndicadorDeEtapas etapas={['Ramo', 'Lugar', 'Recorte']} atual={1} />
 *
 * `atual` começa em 0. As etapas antes dela aparecem como feitas. Com `atual = etapas.length`,
 * todas aparecem feitas e o nó final fica ativo (a tela do resultado, mockup 05).
 */
export function IndicadorDeEtapas({
  etapas,
  atual,
  final = 'Resultado',
  className,
}: {
  etapas: string[]
  atual: number
  /** Nome do nó final. Fica ativo só com `atual = etapas.length` (a tela do resultado). */
  final?: string
  className?: string
}) {
  const indice = Math.min(Math.max(atual, 0), etapas.length)
  type Estado = 'feito' | 'atual' | 'futuro' | 'final'
  const nos: { rotulo: string; estado: Estado; final: boolean }[] = [
    ...etapas.map((rotulo, i) => ({
      rotulo,
      estado: (i < indice ? 'feito' : i === indice ? 'atual' : 'futuro') as Estado,
      final: false,
    })),
    { rotulo: final, estado: indice === etapas.length ? 'atual' : 'final', final: true },
  ]

  return (
    <ol aria-label="Etapas da busca" className={cn('mb-5 flex items-center gap-2', className)}>
      {nos.flatMap((no, i) => [
        i > 0 ? (
          <li
            key={`traco-${i}`}
            role="presentation"
            aria-hidden="true"
            className={cn('h-1 min-w-4 flex-1 rounded-full', i <= indice ? 'bg-ouro' : 'bg-pedra')}
          />
        ) : null,
        <li
          key={no.rotulo}
          aria-current={no.estado === 'atual' ? 'step' : undefined}
          className={cn(
            'flex items-center gap-2 text-sm font-semibold whitespace-nowrap',
            no.estado === 'atual' ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'bg-card border-input grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] text-sm',
              no.estado === 'feito' && 'bg-petroleo border-petroleo text-white',
              no.estado === 'atual' && 'bg-ouro border-ouro text-ouro-tinta',
              no.estado === 'final' && 'border-dashed',
            )}
          >
            {no.estado === 'feito' || no.final ? (
              <CheckIcon className="size-3.5" strokeWidth={3} />
            ) : (
              i + 1
            )}
          </span>
          <span className={cn(no.estado !== 'atual' && 'sr-only sm:not-sr-only')}>{no.rotulo}</span>
          <span className="sr-only">
            {no.estado === 'feito' ? ' (feita)' : no.estado === 'atual' ? ' (você está aqui)' : ''}
          </span>
        </li>,
      ])}
    </ol>
  )
}

/**
 * As escolhas das etapas anteriores, em pílulas com um "certo" (mockups 03, 04 e 08).
 *
 *   <ResumoDasEscolhas itens={['Clínica de estética · 2 atividades', 'Santo André / SP']} />
 */
export function ResumoDasEscolhas({
  itens,
  className,
}: {
  itens: ReactNode[]
  className?: string
}) {
  if (itens.length === 0) return null
  return (
    <ul aria-label="Suas escolhas" className={cn('mb-4 flex flex-wrap gap-1.5', className)}>
      {itens.map((item, i) => (
        <li
          key={i}
          className="bg-pedra inline-flex min-h-7 items-center gap-1.5 rounded-2xl px-3 py-1 text-sm leading-snug font-semibold"
        >
          <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={3} />
          {item}
        </li>
      ))}
    </ul>
  )
}
