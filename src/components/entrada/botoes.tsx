import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'

import { cn } from '@/lib/utils'

/*
 * Botão, círculo e selo das telas de entrada (`design/telas/app.css`: `.pb`, `.circ`, `.tg`;
 * estados em `design/telas/guia.html`, quadros 02 e 03). Só valem dentro de `<TelaDeEntrada>`,
 * que traz os tokens `--entrada-*`.
 *
 * Interação, igual em todas: com o mouse em cima clareia ou escurece um pouco; apertado, encolhe
 * 3%; foco do teclado em anel de ouro (escuro quando a peça já é de ouro), nunca no clique;
 * desligado fica apagado.
 */

/** Anel de foco do teclado: ouro, por fora da peça. Dentro de um bloco de ouro vira escuro. */
export const FOCO_DE_ENTRADA =
  'outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro) [[data-tom=ouro]_&]:focus-visible:outline-(--entrada-petroleo)'

const variantesDoBotao = cva(
  cn(
    'inline-flex h-[54px] shrink-0 cursor-pointer items-center justify-center gap-2.5 rounded-full px-[26px] text-base font-medium whitespace-nowrap select-none [&_svg]:size-[18px] [&_svg]:shrink-0',
    'hover:brightness-[1.22] active:scale-[0.97] motion-safe:transition-[transform,filter] motion-safe:duration-[120ms]',
    'disabled:pointer-events-none disabled:opacity-35 aria-disabled:pointer-events-none aria-disabled:opacity-35',
    FOCO_DE_ENTRADA,
  ),
  {
    variants: {
      tom: {
        /** A ação comum: petróleo escuro. */
        escuro: 'bg-(--entrada-petroleo) text-white',
        /** A ação principal da tela (no máximo uma). */
        ouro: 'bg-(--entrada-ouro) text-(--entrada-sobre-ouro) hover:brightness-95 focus-visible:outline-(--entrada-petroleo)',
        /** A ação comum sobre fundo escuro ("Entrar com Google", "Copiar o código"). */
        branco: 'bg-white text-(--entrada-petroleo) hover:brightness-95',
        /** A secundária: contorno na cor do texto ("Já paguei"). */
        contorno:
          'bg-transparent text-current shadow-[inset_0_0_0_1.5px_currentColor] hover:bg-(--entrada-petroleo)/6 hover:brightness-100',
      },
      largura: {
        /** Do tamanho do texto. */
        texto: '',
        /** A linha inteira, texto à esquerda e ícone à direita (`.pb.bl`). */
        cheia: 'flex w-full justify-between',
      },
      tamanho: {
        normal: '',
        /** `.pb.sm`: 42 px. */
        pequeno: 'h-[42px] px-[18px] text-sm',
      },
    },
    defaultVariants: { tom: 'escuro', largura: 'texto', tamanho: 'normal' },
  },
)

type VariantesDoBotao = VariantProps<typeof variantesDoBotao>

/** Classes do botão para dar cara de botão a um link (`<Link className={classesDoBotao(...)}>`). */
export function classesDoBotao({
  className,
  ...variantes
}: VariantesDoBotao & { className?: string } = {}): string {
  return cn(variantesDoBotao(variantes), className)
}

/**
 * Botão em pílula de 54 px.
 *
 * `esperando="Salvando…"`: o botão trava, mantém o tamanho e a cor cheia e mostra o verbo no lugar
 * do rótulo (o `aria-busy` avisa o leitor de tela).
 */
export function Botao({
  tom,
  largura,
  tamanho,
  esperando,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ComponentProps<'button'> & VariantesDoBotao & { esperando?: string | false | null }) {
  return (
    <button
      type={type}
      aria-busy={esperando ? true : undefined}
      disabled={disabled || Boolean(esperando)}
      className={classesDoBotao({
        tom,
        largura,
        tamanho,
        // Esperando não é "desligado": a cor continua cheia, só não aceita toque.
        className: cn(esperando && 'disabled:opacity-100', className),
      })}
      {...props}
    >
      {esperando || children}
    </button>
  )
}

const variantesDoCirculo = cva(
  cn(
    'grid shrink-0 cursor-pointer place-items-center rounded-full [&_svg]:size-[18px]',
    'hover:brightness-[0.94] active:scale-[0.97] motion-safe:transition-[transform,filter] motion-safe:duration-[120ms]',
    'disabled:pointer-events-none disabled:opacity-35',
    FOCO_DE_ENTRADA,
  ),
  {
    variants: {
      tom: {
        /** Sobre o topo escuro: contorno branco (voltar, Suporte). */
        contorno: 'text-white shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.7)]',
        /** Fechar, no cabeçalho de uma tela escura: contorno branco cheio. */
        'contorno-forte': 'text-white shadow-[inset_0_0_0_1.5px_#fff] [&_svg]:size-[22px]',
        /** A ação da linha: enviar. */
        ouro: 'bg-(--entrada-ouro) text-(--entrada-sobre-ouro) focus-visible:outline-(--entrada-petroleo)',
      },
      tamanho: {
        /** 42 px: o padrão do guia. */
        normal: 'size-[42px]',
        /** 46 px: no topo escuro. */
        topo: 'size-[46px]',
        /** 48 px: o enviar da conversa. */
        envio: 'size-12',
        /** 54 px: o fechar do cabeçalho escuro. */
        grande: 'size-[54px]',
      },
    },
    defaultVariants: { tom: 'contorno', tamanho: 'normal' },
  },
)

type VariantesDoCirculo = VariantProps<typeof variantesDoCirculo>

/** Classes do círculo para um link (o voltar do topo). Dê `aria-label` ao link. */
export function classesDoCirculo({
  className,
  ...variantes
}: VariantesDoCirculo & { className?: string } = {}): string {
  return cn(variantesDoCirculo(variantes), className)
}

/** Ação só com ícone, em círculo. O `rotulo` é o nome para o leitor de tela ("Voltar", "Enviar"). */
export function Circulo({
  rotulo,
  tom,
  tamanho,
  className,
  children,
  type = 'button',
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & VariantesDoCirculo & { rotulo: string }) {
  return (
    <button
      type={type}
      aria-label={rotulo}
      className={classesDoCirculo({ tom, tamanho, className })}
      {...props}
    >
      {children}
    </button>
  )
}

const variantesDoSelo = cva(
  // 14 px no celular (decisão de 10/12), 12 px no computador.
  'inline-flex h-6 items-center rounded-full px-3 text-sm font-semibold whitespace-nowrap lg:text-xs',
  {
    variants: {
      tom: {
        ouro: 'bg-(--entrada-ouro) text-(--entrada-sobre-ouro)',
        branco: 'bg-white text-(--entrada-texto)',
        contorno: 'shadow-[inset_0_0_0_1px_currentColor]',
        escuro: 'bg-(--entrada-petroleo) text-white',
        /** Só para o que parou. */
        vermelho: 'bg-(--entrada-vermelho) text-white',
      },
    },
    defaultVariants: { tom: 'ouro' },
  },
)

/** Estado ou destaque em uma ou duas palavras ("Convite do Rafael · 30% na 1ª cobrança", "−58%"). */
export function Selo({
  tom,
  className,
  children,
}: VariantProps<typeof variantesDoSelo> & { className?: string; children: ReactNode }) {
  return <span className={cn(variantesDoSelo({ tom }), className)}>{children}</span>
}
