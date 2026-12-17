import { cn } from '@/lib/utils'

/**
 * Bolinha de "mensagem nova do suporte". Aparece sozinha, por CSS: o chat de suporte põe o
 * atributo `data-suporte-nao-lido` no <html> enquanto houver resposta que a pessoa não viu.
 */
export function PontoDoSuporte({
  prefixo = '',
  className,
}: {
  /** Texto antes da frase do leitor de tela (": "), quando a bolinha vem depois de um nome. */
  prefixo?: string
  className?: string
}) {
  return (
    <span
      data-slot="ponto-do-suporte"
      className={cn(
        'bg-sinal-vermelho hidden size-2.5 shrink-0 rounded-full [html[data-suporte-nao-lido]_&]:block',
        className,
      )}
    >
      <span className="sr-only">{prefixo}Mensagem nova do suporte</span>
    </span>
  )
}
