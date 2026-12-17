import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * Faixa de aviso: amarela, colada embaixo do cabeçalho, para a situação da tela ou do app inteiro
 * (sem conexão, o pagamento não passou, o PJ Closer está respondendo, conversa encerrada). Para um
 * problema de um bloco da tela, use o recado (`AvisoFixo`); para um campo, o erro no próprio campo.
 *
 * Fica colada no cabeçalho quando é o primeiro elemento da tela, antes da <Pagina>:
 *
 *   <FaixaDeAviso titulo="O pagamento não passou." acao={<Link ...>Pagar a assinatura</Link>}>
 *     Os envios estão parados.
 *   </FaixaDeAviso>
 *   <Pagina>...</Pagina>
 *
 * `colada={false}`: a mesma faixa dentro do conteúdo, com os cantos arredondados (lista que perdeu
 * a conexão no meio da tela).
 */
export function FaixaDeAviso({
  titulo,
  acao,
  colada = true,
  className,
  children,
  ...props
}: {
  /** O que aconteceu, em negrito, antes do texto. */
  titulo?: ReactNode
  /** A saída: um botão (`size="sm"`) ou link. */
  acao?: ReactNode
  colada?: boolean
  className?: string
  children?: ReactNode
  'data-slot'?: string
  'data-tom'?: string
}) {
  return (
    <div
      role="status"
      data-slot="faixa-de-aviso"
      className={cn(
        'bg-faixa text-faixa-texto text-base',
        colada ? 'px-4.5 py-3 sm:px-6 lg:px-10' : 'rounded-lg px-4 py-3',
        className,
      )}
      {...props}
    >
      <p>
        {titulo ? <strong className="font-bold">{titulo} </strong> : null}
        {children}
      </p>
      {acao ? <div className="mt-2.5 flex flex-wrap gap-2">{acao}</div> : null}
    </div>
  )
}
