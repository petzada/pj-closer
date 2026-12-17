import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircleIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

/**
 * Foco de teclado dos controles em pílula: contorno petróleo por fora de um halo de ouro. O
 * contorno escuro aparece sobre fundo claro; o halo, sobre fundo escuro.
 */
const FOCO_DE_CONTROLE =
  'outline-petroleo outline-offset-[3px] focus-visible:outline-2 focus-visible:ring-3 focus-visible:ring-ouro'

// Botão em pílula de 48 px (toque de 44 px no mínimo): o usuário do PJ Closer está quase sempre no
// celular. O pressionar não tem transição: no toque, a resposta precisa aparecer na hora.
const variantes = cva(
  cn(
    "group/button aria-invalid:border-destructive inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-transparent bg-clip-padding text-base font-semibold whitespace-nowrap transition-colors select-none active:scale-[0.98] active:transition-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
    FOCO_DE_CONTROLE,
  ),
  {
    variants: {
      variant: {
        // Principal: sempre petróleo com texto branco, dentro ou fora do bloco de ouro. Dentro de um
        // bloco escuro ele sai branco sozinho (veja `--primary` em `globals.css`).
        default:
          'bg-primary text-primary-foreground hover:bg-primary-ativo active:bg-primary-ativo',
        // Secundário: pedra.
        secondary:
          'bg-secondary text-secondary-foreground hover:brightness-95 active:brightness-90 aria-expanded:brightness-95',
        // Contorno: o secundário de quando o fundo já é pedra (dentro de um bloco `plano`).
        outline:
          'border-input bg-card text-foreground hover:bg-muted active:bg-muted aria-expanded:bg-muted',
        ghost: 'text-foreground hover:bg-muted active:bg-muted aria-expanded:bg-muted',
        // Só para ação sem volta.
        destructive: 'bg-destructive text-white hover:brightness-95 active:brightness-[0.86]',
        // Branco à força: a saída dentro de um recado colorido ou de um estado de erro.
        branco: 'text-foreground active:bg-pedra hover:bg-pedra bg-white',
        // Secundário de dentro do bloco escuro ("Pausar" na campanha em foco): branco translúcido.
        // Só sobre petróleo; `ghost`, `secondary` e `link` não servem lá.
        translucido: 'bg-white/14 text-white hover:bg-white/22 active:bg-white/22',
        // Terciário: link sublinhado, com 44 px de toque.
        link: 'text-foreground active:bg-muted h-auto! min-h-11 rounded-md px-0! underline underline-offset-4 hover:no-underline',
        // O link vermelho de uma saída sem volta que não é a ação da tela ("Cancelar assinatura").
        'link-perigo':
          'text-perigo active:bg-perigo-claro h-auto! min-h-11 rounded-md px-0! underline underline-offset-4 hover:no-underline',
      },
      size: {
        default: 'h-12 gap-2 px-5',
        sm: 'h-11 gap-1.5 px-4',
        lg: 'h-12 gap-2.5 px-7',
        icon: 'size-12',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

type PropsDasVariantes = VariantProps<typeof variantes>

/**
 * Classes de botão para dar cara de botão a outro elemento (`<Link className={buttonVariants()}>`).
 * Já sai com os conflitos do Tailwind resolvidos: a base traz `border-transparent` e a variante
 * `outline` traz `border-input`; sem isso as duas iam para o elemento e a borda sumia.
 */
function buttonVariants({
  className,
  ...props
}: PropsDasVariantes & { className?: string } = {}): string {
  return cn(variantes(props), className)
}

/**
 * `carregando`: o botão trava e mostra que está trabalhando.
 *
 * - Com o verbo (`carregando={salvando && 'Salvando…'}`): girador e o verbo no lugar do rótulo. É
 *   o padrão das telas novas.
 * - Só `true`: girador no lugar do rótulo, sem mudar de tamanho (o rótulo continua no layout, só
 *   invisível, e segue sendo o nome do botão para o leitor de tela).
 *
 * Nos dois casos quem avisa do estado é o `aria-busy`.
 */
function Button({
  className,
  variant = 'default',
  size = 'default',
  carregando = false,
  disabled,
  children,
  ...props
}: ButtonPrimitive.Props & PropsDasVariantes & { carregando?: boolean | string }) {
  const trabalhando = Boolean(carregando)
  const verbo = typeof carregando === 'string' ? carregando : null

  return (
    <ButtonPrimitive
      data-slot="button"
      data-carregando={trabalhando ? '' : undefined}
      aria-busy={trabalhando ? true : undefined}
      className={cn(
        variantes({ variant, size, className }),
        // Carregando não é "indisponível": o botão segue com a cor cheia, só não aceita clique.
        trabalhando && 'relative disabled:opacity-100 aria-disabled:opacity-100',
      )}
      {...props}
      disabled={disabled || trabalhando}
    >
      {verbo ? (
        <>
          <LoaderCircleIcon
            aria-hidden="true"
            data-slot="girador-do-botao"
            className="animate-spin"
          />
          {verbo}
        </>
      ) : trabalhando ? (
        <>
          {/* `opacity-0` e não `invisible`: o rótulo some da tela mas continua sendo o nome do botão. */}
          <span
            data-slot="rotulo-do-botao"
            className="inline-flex min-w-0 items-center justify-center gap-[inherit] opacity-0"
          >
            {children}
          </span>
          <span
            data-slot="girador-do-botao"
            aria-hidden="true"
            className="absolute inset-0 grid place-items-center"
          >
            <LoaderCircleIcon className="animate-spin" />
          </span>
        </>
      ) : (
        children
      )}
    </ButtonPrimitive>
  )
}

export { Button, buttonVariants, FOCO_DE_CONTROLE }
