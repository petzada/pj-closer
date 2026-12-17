'use client'

import { useId, type ComponentProps, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

import { FOCO_DE_ENTRADA } from './botoes'

/*
 * Campo, toques e abas das telas de entrada (`design/telas/app.css`: `.fld`, `.err2`, `.chips`,
 * `.tabs2`; estados em `design/telas/guia.html`, quadro 04).
 */

/**
 * Campo de 66 px (`.fld`). Estados: vazio (texto de exemplo apagado), em uso (contorno escuro),
 * preenchido, erro (contorno vermelho e a frase embaixo) e desligado (apagado).
 *
 * `rotulo` é o nome do campo para o leitor de tela quando a tela não mostra um rótulo visível.
 */
export function Campo({
  icone,
  erro,
  rotulo,
  className,
  disabled,
  id,
  ...props
}: Omit<ComponentProps<'input'>, 'aria-label'> & {
  icone?: ReactNode
  erro?: string | null
  rotulo: string
}) {
  const idGerado = useId()
  const idDoCampo = id ?? idGerado
  const idDoErro = `${idDoCampo}-erro`

  return (
    // O erro fica colado no campo (`.err2`: 2 px abaixo dele).
    <div className="grid gap-0.5">
      <label
        htmlFor={idDoCampo}
        className={cn(
          'flex h-[66px] cursor-text items-center gap-3.5 rounded-[22px] bg-white px-[22px] text-base [&_svg]:size-[22px] [&_svg]:shrink-0 [&_svg]:text-(--entrada-petroleo)',
          'focus-within:shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)]',
          erro && 'shadow-[inset_0_0_0_1.5px_var(--entrada-vermelho)]!',
          disabled && 'cursor-default opacity-45',
          className,
        )}
      >
        {icone}
        <input
          id={idDoCampo}
          aria-label={rotulo}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? idDoErro : undefined}
          disabled={disabled}
          className="h-full min-w-0 flex-1 bg-transparent text-(--entrada-texto) outline-none placeholder:text-(--entrada-marcador)"
          {...props}
        />
      </label>
      {erro && (
        <p id={idDoErro} className="px-1.5 text-sm text-(--entrada-vermelho)">
          {erro}
        </p>
      )}
    </div>
  )
}

/** Um ao lado do outro, quebrando linha quando não cabem (`.chips`). */
export function Toques({
  rotulo,
  className,
  children,
}: {
  /** Nome do grupo para o leitor de tela ("Tipos de empresa", "Parcelas"). */
  rotulo?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div role="group" aria-label={rotulo} className={cn('flex flex-wrap gap-2', className)}>
      {children}
    </div>
  )
}

/**
 * Uma opção curta em pílula de 44 px (`.chips a`): resposta rápida na conversa ("Barbearia") ou
 * escolha entre poucas opções ("1x R$ 599"). `escolhido` pinta de escuro e marca `aria-pressed`;
 * sem `escolhido` ela é uma resposta de um toque só.
 */
export function Toque({
  escolhido,
  className,
  children,
  type = 'button',
  ...props
}: ComponentProps<'button'> & { escolhido?: boolean }) {
  return (
    <button
      type={type}
      aria-pressed={escolhido === undefined ? undefined : escolhido}
      className={cn(
        'flex h-11 cursor-pointer items-center rounded-full px-[11px] text-base shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)] select-none lg:px-[18px] lg:text-[15px]',
        'hover:bg-(--entrada-petroleo)/6 active:scale-[0.97] motion-safe:transition-transform motion-safe:duration-[120ms]',
        'disabled:pointer-events-none disabled:opacity-35',
        escolhido && 'bg-(--entrada-petroleo) text-white hover:bg-(--entrada-petroleo)',
        FOCO_DE_ENTRADA,
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

export type OpcaoDaAba<V extends string> = { valor: V; rotulo: ReactNode }

/**
 * Abas de contorno (`.tabs2`): trocam a vista ("Mensal" e "Anual", "Pix Automático" e "Cartão").
 * `tom="escuro"` dentro do topo escuro do celular; `"claro"` sobre o fundo claro do computador.
 */
export function Abas<V extends string>({
  opcoes,
  valor,
  aoEscolher,
  rotulo,
  tom = 'escuro',
  className,
}: {
  opcoes: readonly OpcaoDaAba<V>[]
  valor: V
  aoEscolher: (valor: V) => void
  rotulo: string
  tom?: 'escuro' | 'claro'
  className?: string
}) {
  return (
    <div
      role="group"
      aria-label={rotulo}
      className={cn('flex gap-1.5 lg:gap-2', tom === 'escuro' && 'mt-6', className)}
    >
      {opcoes.map((opcao) => {
        const escolhida = opcao.valor === valor
        return (
          <button
            key={opcao.valor}
            type="button"
            aria-pressed={escolhida}
            onClick={() => aoEscolher(opcao.valor)}
            className={cn(
              'flex h-[46px] cursor-pointer items-center rounded-[14px] px-2.5 text-base whitespace-nowrap select-none lg:px-5 lg:text-[15px]',
              'active:scale-[0.97] motion-safe:transition-transform motion-safe:duration-[120ms]',
              FOCO_DE_ENTRADA,
              tom === 'escuro'
                ? escolhida
                  ? 'text-white shadow-[inset_0_0_0_1.5px_#fff]'
                  : 'text-(--entrada-apoio-no-escuro) shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.35)] hover:text-white'
                : escolhida
                  ? 'text-(--entrada-petroleo) shadow-[inset_0_0_0_1.5px_var(--entrada-petroleo)]'
                  : 'text-(--entrada-apoio) shadow-[inset_0_0_0_1.5px_var(--entrada-suave)] hover:text-(--entrada-petroleo)',
            )}
          >
            {opcao.rotulo}
          </button>
        )
      })}
    </div>
  )
}
