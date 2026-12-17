import type { ComponentProps } from 'react'

import { cn } from '@/lib/utils'

/**
 * Bloco de destaque em ouro: "olhe aqui". Só para o número que importa na tela (quem espera você,
 * empresas prontas para abordar, o próximo passo da conta nova). No máximo um por tela, e só
 * quando há algo para olhar. O botão de dentro é o principal de sempre (petróleo).
 *
 *   <BlocoDeOuro>
 *     <NumeroDeDestaque>3</NumeroDeDestaque>
 *     <p className="mt-2 mb-3.5 text-lg font-bold">empresas esperando a sua resposta</p>
 *     <Button className="w-full">Responder agora</Button>
 *   </BlocoDeOuro>
 */
export function BlocoDeOuro({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="bloco-de-ouro"
      className={cn('bg-ouro text-ouro-tinta rounded-2xl p-5', className)}
      {...props}
    />
  )
}

/**
 * Bloco escuro (petróleo): "o que está rodando" (campanha em foco, número conectado, preço, chat
 * de suporte). Dentro dele o botão principal sai branco sozinho (o `<Button>` padrão) e o texto de
 * apoio usa `text-petroleo-apoio`.
 */
export function BlocoEscuro({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="bloco-escuro"
      className={cn('bg-petroleo flex flex-col gap-2.5 rounded-2xl p-5 text-white', className)}
      {...props}
    />
  )
}

/** Número de destaque: 60 px / 800 (ou 72 px com `grande`). Vai dentro de um bloco de destaque. */
export function NumeroDeDestaque({
  grande = false,
  className,
  ...props
}: ComponentProps<'p'> & { grande?: boolean }) {
  return (
    <p
      data-slot="numero-de-destaque"
      className={cn(
        'leading-[0.9] font-extrabold tracking-[-0.03em] tabular-nums',
        grande ? 'text-[4.5rem]' : 'text-[3.75rem]',
        className,
      )}
      {...props}
    />
  )
}
