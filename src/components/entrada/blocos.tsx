'use client'

import { CheckIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Ilustracao, type PoseDaIlustracao } from '@/components/base/ilustracao'
import { cn } from '@/lib/utils'

/*
 * Blocos das telas de entrada (`design/telas/app.css`: `.bt`, `.bt.wide.inl`, `.bento.pls`,
 * `.bt.pl`, `.sel`). Blocos só em ouro, branco e petróleo escuro; ouro é "olhe aqui"; o escolhido é
 * sempre escuro cheio. Vermelho só quando algo parou.
 */

const TONS_DO_BLOCO = {
  escuro: 'bg-(--entrada-petroleo) text-white',
  ouro: 'bg-(--entrada-ouro) text-(--entrada-sobre-ouro)',
  branco: 'bg-white text-(--entrada-texto)',
  vermelho: 'bg-(--entrada-vermelho) text-white',
} as const

/**
 * Um bloco de 150 px na largura toda (`.bt.wide.inl`): o resultado da busca na conversa ("Achei
 * 38"), o número a conectar, a forma de pagamento. Leva um `numero` (50 px, leve) ou uma `frase`
 * (24 px), a `legenda` embaixo e, se quiser, a assistente no canto.
 */
export function Bloco({
  tom = 'branco',
  titulo,
  numero,
  frase,
  legenda,
  pose,
  className,
}: {
  tom?: keyof typeof TONS_DO_BLOCO
  titulo: ReactNode
  numero?: ReactNode
  frase?: ReactNode
  legenda?: ReactNode
  pose?: PoseDaIlustracao
  className?: string
}) {
  return (
    <div
      data-tom={tom}
      className={cn(
        'relative flex h-[150px] flex-none flex-col justify-between rounded-3xl p-[18px]',
        TONS_DO_BLOCO[tom],
        className,
      )}
    >
      <div className="flex justify-between text-base font-medium lg:text-[15px]">{titulo}</div>
      <div>
        {numero !== undefined && (
          <div className="text-[50px] leading-[50px] font-normal tracking-[-0.02em]">{numero}</div>
        )}
        {frase && (
          <div className="max-w-[180px] text-2xl leading-7 font-medium tracking-[-0.01em]">
            {frase}
          </div>
        )}
        {legenda && (
          <small
            className={cn(
              'mt-1 block max-w-[170px] text-sm leading-[18px] lg:text-xs lg:leading-4',
              tom === 'branco' ? 'opacity-75' : 'opacity-85',
            )}
          >
            {legenda}
          </small>
        )}
      </div>
      {pose && <Ilustracao pose={pose} tamanho="m" className="absolute right-3.5 bottom-3.5" />}
    </div>
  )
}

export type OpcaoDePlano<V extends string> = {
  valor: V
  nome: ReactNode
  /** "R$ 119,90" */
  preco: ReactNode
  /** "por mês", "por ano", "no 1º mês" */
  periodo: ReactNode
  /** O preço cheio riscado acima do preço, com promoção ou desconto da conta ("R$ 97"). */
  riscado?: ReactNode
  /** Até três itens curtos ("O dobro de buscas"). */
  itens: readonly ReactNode[]
}

/**
 * Os dois planos lado a lado (`.bento.pls` com `.bt.pl`). É um grupo de opções de verdade (rádio):
 * setas do teclado trocam, e o escolhido fica escuro com o sinal de ouro. `name` deixa o valor ir
 * junto num `<form>`.
 */
export function EscolhaDePlano<V extends string>({
  opcoes,
  valor,
  aoEscolher,
  rotulo = 'Plano',
  name = 'plano',
}: {
  opcoes: readonly OpcaoDePlano<V>[]
  valor: V
  aoEscolher: (valor: V) => void
  rotulo?: string
  name?: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={rotulo}
      className="grid grid-cols-2 [grid-template-rows:300px] gap-3 lg:[grid-template-rows:262px]"
    >
      {opcoes.map((opcao) => {
        const escolhido = opcao.valor === valor
        return (
          <label
            key={opcao.valor}
            className={cn(
              'relative flex cursor-pointer flex-col justify-start gap-[22px] rounded-3xl p-[18px] select-none',
              'active:scale-[0.97] motion-safe:transition-[transform,background-color,color] motion-safe:duration-[120ms]',
              'has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-(--entrada-ouro)',
              escolhido
                ? 'bg-(--entrada-petroleo) text-white'
                : 'bg-white text-(--entrada-texto) hover:shadow-[inset_0_0_0_1.5px_var(--entrada-suave)]',
            )}
          >
            <input
              type="radio"
              name={name}
              value={opcao.valor}
              checked={escolhido}
              onChange={() => aoEscolher(opcao.valor)}
              className="sr-only"
            />
            <span className="flex items-center justify-between text-base font-medium lg:text-[15px]">
              {opcao.nome}
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-[26px] place-items-center rounded-full',
                  escolhido
                    ? 'bg-(--entrada-ouro) text-(--entrada-sobre-ouro)'
                    : 'opacity-50 shadow-[inset_0_0_0_1.5px_currentColor]',
                )}
              >
                {escolhido && <CheckIcon className="size-3.5" />}
              </span>
            </span>
            <span>
              {opcao.riscado ? (
                <s className="block text-sm leading-[18px] opacity-60">
                  <span className="sr-only">em vez de </span>
                  {opcao.riscado}
                </s>
              ) : null}
              <span className="block text-[26px] leading-[30px] font-medium tracking-[-0.01em]">
                {opcao.preco}
                <small className="mt-1 block text-sm font-normal whitespace-nowrap opacity-75 lg:text-xs">
                  {opcao.periodo}
                </small>
              </span>
              <ul className="mt-3 grid min-h-16 list-none gap-1.5 p-0 text-base leading-[21px] opacity-85 lg:text-[13px] lg:leading-[17px]">
                {opcao.itens.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </span>
          </label>
        )
      })}
    </div>
  )
}
