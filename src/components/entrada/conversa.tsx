import { PencilIcon, SendIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

import { cn } from '@/lib/utils'

import { Circulo } from './botoes'

/*
 * A conversa do começo com a assistente (`design/telas/app.css`: `.bub.cvb`, `.it`, `.me`, `.msgc`,
 * `.send.m`; quadros de `design/telas/comecar.html`). A assistente fala em escuro, você em branco.
 */

/**
 * As falas, de baixo para cima (a mais nova fica junto da barra de envio). O leitor de tela anuncia
 * cada fala nova (`role="log"`).
 */
export function Conversa({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      role="log"
      aria-live="polite"
      className={cn(
        'flex flex-1 flex-col justify-end gap-2.5 px-[22px] pt-5 pb-3.5 text-base leading-[21px] lg:px-0 lg:pb-4 lg:text-[15px]',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** Fala da assistente, em escuro. `erro`: em vermelho, quando algo falhou ("Não consegui buscar agora…"). */
export function FalaDaAssistente({ erro, children }: { erro?: boolean; children: ReactNode }) {
  return (
    <p
      className={cn(
        'max-w-[78%] self-start rounded-[20px] rounded-bl-[6px] px-4 py-3 text-white',
        erro ? 'bg-(--entrada-vermelho)' : 'bg-(--entrada-petroleo)',
      )}
    >
      {children}
    </p>
  )
}

/** A sua resposta, em branco, à direita. */
export function FalaSua({ children }: { children: ReactNode }) {
  return (
    <p className="max-w-[78%] self-end rounded-[20px] rounded-br-[6px] bg-white px-4 py-3">
      {children}
    </p>
  )
}

/**
 * A primeira mensagem pronta, dentro da conversa (`.msgc`). `aoMudar` mostra o "Mudar";
 * `editando` dá o contorno escuro de quando ela está sendo mudada (`.msgc.ed`) e põe o que vier em
 * `children` no lugar do texto.
 */
export function MensagemPronta({
  texto,
  titulo = 'Primeira mensagem',
  aoMudar,
  editando,
  children,
}: {
  texto: ReactNode
  titulo?: ReactNode
  aoMudar?: () => void
  editando?: boolean
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        'grid gap-2 rounded-[22px] bg-white px-5 py-[18px]',
        editando && 'shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)]',
      )}
    >
      <small className="text-sm text-(--entrada-apoio) lg:text-xs">{titulo}</small>
      {editando && children ? children : <p className="text-base leading-[23px]">{texto}</p>}
      {aoMudar && !editando && (
        <button
          type="button"
          onClick={aoMudar}
          className="-my-2.5 flex min-h-11 w-fit cursor-pointer items-center gap-1.5 rounded-full text-base font-medium outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro) lg:text-sm [&_svg]:size-[15px]"
        >
          <PencilIcon aria-hidden="true" /> Mudar
        </button>
      )}
    </div>
  )
}

/**
 * A barra de escrever da conversa (`.send.m`): campo em pílula branca e o enviar em ouro. É um
 * `<form>`: quem usa passa `onSubmit` (ou `action`) e lê o campo pelo `name`.
 */
export function BarraDeEnvio({
  rotulo,
  placeholder,
  name = 'resposta',
  desligada,
  campo,
  className,
  ...props
}: Omit<ComponentProps<'form'>, 'children'> & {
  /** Nome do campo para o leitor de tela ("Sua resposta"). */
  rotulo: string
  placeholder?: string
  name?: string
  desligada?: boolean
  /** Atributos extras do campo (valor controlado, `inputMode`, `autoComplete`). */
  campo?: Omit<ComponentProps<'input'>, 'name' | 'placeholder' | 'disabled' | 'aria-label'>
}) {
  return (
    <form
      className={cn(
        'mx-[18px] mb-[max(22px,env(safe-area-inset-bottom))] flex h-[58px] flex-none items-center gap-2.5 rounded-full bg-white pr-[5px] pl-[18px] text-base',
        'focus-within:shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)]',
        'lg:mx-0 lg:mb-0 lg:h-14 lg:text-[15px]',
        desligada && 'opacity-45',
        className,
      )}
      {...props}
    >
      <input
        name={name}
        aria-label={rotulo}
        placeholder={placeholder}
        disabled={desligada}
        autoComplete="off"
        className="h-full min-w-0 flex-1 bg-transparent text-(--entrada-texto) outline-none placeholder:text-(--entrada-apoio)"
        {...campo}
      />
      <Circulo rotulo="Enviar" tom="ouro" tamanho="envio" type="submit" disabled={desligada}>
        <SendIcon aria-hidden="true" />
      </Circulo>
    </form>
  )
}
