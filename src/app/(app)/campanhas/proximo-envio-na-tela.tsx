// A linha da próxima mensagem dentro do bloco da campanha (lista e campanha aberta): relógio e a
// hora estimada, ou o ícone de atenção e o motivo da espera, com a saída em link. Só exibe o que
// `textoDoProximoEnvio` decidiu.
import Link from 'next/link'
import { ClockIcon, TriangleAlertIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DESTINO_DA_SAIDA, type EsperaNaTela } from './proximo-envio'

export function LinhaDoProximoEnvio({
  espera,
  sobre,
  comSaida = true,
  className,
}: {
  espera: EsperaNaTela
  /** Dentro do bloco escuro (campanha em foco) ou de um bloco claro. */
  sobre: 'escuro' | 'claro'
  /** Mostra o link da saída ("Ver o número"). Desligue quando a tela já tem o botão ao lado. */
  comSaida?: boolean
  className?: string
}) {
  const escuro = sobre === 'escuro'
  const destino = comSaida && espera.saida ? DESTINO_DA_SAIDA[espera.saida] : undefined
  // Problema com saída troca o relógio pelo ícone de atenção: o estado nunca fica só na cor.
  const Icone = !espera.temHora && espera.saida ? TriangleAlertIcon : ClockIcon
  return (
    <div
      data-slot="proximo-envio"
      className={cn(
        'flex items-start gap-2.5 border-t pt-3',
        escuro ? 'border-white/15' : 'border-border',
        className,
      )}
    >
      <Icone
        aria-hidden="true"
        className={cn('mt-0.5 size-5 shrink-0', escuro ? 'text-white' : 'text-foreground')}
      />
      <div className="min-w-0 flex-1">
        <p className="leading-snug font-bold">{espera.linha}</p>
        {espera.detalhe ? (
          <p className={escuro ? 'text-petroleo-apoio' : 'text-muted-foreground'}>
            {espera.detalhe}
          </p>
        ) : null}
        {destino ? (
          <Link
            href={destino.href}
            className={cn(
              'focus-visible:ring-ring relative z-10 inline-flex min-h-11 items-center rounded-md font-semibold underline underline-offset-4 outline-none focus-visible:ring-2',
              escuro ? 'text-white' : 'text-foreground',
            )}
          >
            {destino.rotulo}
          </Link>
        ) : null}
      </div>
    </div>
  )
}
