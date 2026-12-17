import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'
import { formatarNumero } from './formatar'

/** Um passo do caminho do número: "Brasil 18.420", "Santo André 214", "90 dias 87". */
export interface PassoDoCaminho {
  rotulo: string
  numero: number
}

/**
 * A contagem antes de gastar a busca (DESIGN.md, estados de Buscar): um bloco discreto em pedra,
 * com o número em destaque e a frase que o explica. Não busca nada: a tela passa o número e os
 * textos (antes do resultado, nunca "com WhatsApp", R7.2). Não é o bloco de ouro: o ouro fica para
 * o resultado.
 *
 *   <CartaoDeGanho
 *     numero={214}
 *     titulo="abriram em Santo André / SP no último ano"
 *     caminho={[{ rotulo: 'Brasil', numero: 18420 }, { rotulo: 'Santo André', numero: 214 }]}
 *     nota="..."
 *   />
 *
 * `carregando` mostra que o número está sendo recontado (sem sumir com o anterior).
 */
export function CartaoDeGanho({
  numero,
  titulo,
  caminho,
  nota,
  carregando = false,
  className,
}: {
  numero?: number | null
  titulo: ReactNode
  caminho?: PassoDoCaminho[]
  nota?: ReactNode
  carregando?: boolean
  className?: string
}) {
  const temNumero = typeof numero === 'number'

  return (
    <section
      aria-label="O que a busca já achou"
      aria-live="polite"
      aria-busy={carregando || undefined}
      data-slot="cartao-de-ganho"
      className={cn('bg-pedra rounded-xl px-4 py-3.5', className)}
    >
      <p>
        {temNumero ? (
          <b
            className={cn(
              'mr-1.5 text-[1.625rem] leading-none font-extrabold tracking-[-0.02em] tabular-nums transition-opacity motion-reduce:transition-none',
              carregando && 'opacity-50 motion-safe:animate-pulse',
            )}
          >
            {formatarNumero(numero)}
          </b>
        ) : null}
        <span className="font-semibold">{titulo}</span>
      </p>
      {caminho && caminho.length > 0 ? (
        <p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {caminho.map((passo, i) => (
            <span key={`${passo.rotulo}-${i}`} className="inline-flex items-center gap-2">
              {i > 0 ? <span aria-hidden="true">→</span> : null}
              <span>
                {passo.rotulo}{' '}
                <b className="text-foreground font-bold tabular-nums">
                  {formatarNumero(passo.numero)}
                </b>
              </span>
            </span>
          ))}
        </p>
      ) : null}
      {nota ? <p className="text-muted-foreground mt-1">{nota}</p> : null}
    </section>
  )
}
