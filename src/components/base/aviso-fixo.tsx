import type { ReactNode } from 'react'
import {
  CircleCheckIcon,
  InfoIcon,
  OctagonAlertIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react'

import { Ilustracao, type PoseDaIlustracao } from '@/components/base/ilustracao'
import { cn } from '@/lib/utils'

const TONS = {
  info: { classes: 'bg-pedra', cor: 'text-foreground', icone: InfoIcon },
  sucesso: { classes: 'bg-sucesso-claro', cor: 'text-sucesso', icone: CircleCheckIcon },
  atencao: { classes: 'bg-atencao-claro', cor: 'text-atencao', icone: TriangleAlertIcon },
  perigo: { classes: 'bg-perigo-claro', cor: 'text-perigo', icone: OctagonAlertIcon },
} as const

/**
 * Recado: bloco de cor suave, sem borda, dentro do conteúdo, para um problema daquele bloco da
 * tela, sempre com a saída (número desconectado, envios pausados, não deu para salvar). Fica na
 * tela enquanto valer.
 *
 * Não é a faixa de aviso (`FaixaDeAviso`, amarela, colada no cabeçalho, para a situação da tela ou
 * do app inteiro) nem o aviso rápido (`avisar`, resultado de um clique, some sozinho).
 *
 *   <AvisoFixo
 *     tom="atencao"
 *     titulo="Envios pausados"
 *     acao={<Button variant="branco">Conectar de novo</Button>}
 *   >
 *     Seu número desconectou do WhatsApp.
 *   </AvisoFixo>
 *
 * A saída, dentro do recado colorido, é o botão branco.
 *
 * `ilustracao`: a assistente (78 px) no lugar do ícone, nos recados decididos em
 * `design/telas/ilustracao-no-app.html` (número fora do ar, cobrança recusada na Conta).
 */
export function AvisoFixo({
  tom = 'info',
  titulo,
  acao,
  icone,
  ilustracao,
  className,
  children,
}: {
  tom?: keyof typeof TONS
  /** Troca o ícone pela assistente nesta pose. */
  ilustracao?: PoseDaIlustracao
  /** Troca o ícone padrão do tom (a cor continua a do tom). */
  icone?: LucideIcon
  titulo?: ReactNode
  acao?: ReactNode
  className?: string
  children?: ReactNode
}) {
  const { classes, cor, icone: padrao } = TONS[tom]
  const Icone = icone ?? padrao

  return (
    <div
      role={tom === 'perigo' || tom === 'atencao' ? 'alert' : 'status'}
      data-slot="aviso-fixo"
      data-tom={tom}
      className={cn(
        'flex gap-3 rounded-xl p-4 text-base',
        ilustracao && 'gap-3.5',
        classes,
        className,
      )}
    >
      {ilustracao ? (
        <Ilustracao pose={ilustracao} tamanho="p" sombra className="mt-0.5" />
      ) : (
        <Icone aria-hidden="true" className={cn('mt-0.5 size-5.5 shrink-0', cor)} />
      )}
      <div className="min-w-0 flex-1">
        {titulo ? <p className={cn('leading-snug font-bold', cor)}>{titulo}</p> : null}
        {children ? <div className={cn(titulo && 'mt-1')}>{children}</div> : null}
        {acao ? <div className="mt-3 flex flex-wrap gap-2">{acao}</div> : null}
      </div>
    </div>
  )
}
