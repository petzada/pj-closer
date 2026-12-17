import { cn } from '@/lib/utils'

// TODO(M0.5): a identidade visual do PJ Closer ainda não existe. Este componente guarda o lugar das
// ilustrações herdadas (as poses abaixo) com um espaço reservado neutro, do mesmo tamanho, para as
// telas não pularem o layout. Quando a M0.5 definir as ilustrações, troque o conteúdo daqui.

/** As poses que as telas pedem, com a proporção (largura, altura) do espaço reservado. */
const PROPORCOES = {
  comemorando: [408, 459],
  curiosa: [391, 404],
  dormindo: [438, 362],
  esperando: [439, 334],
  espiando: [444, 273],
  buscando: [538, 437],
  preocupada: [446, 337],
} as const satisfies Record<string, readonly [number, number]>

export type PoseDaIlustracao = keyof typeof PROPORCOES

export const POSES_DA_ILUSTRACAO = Object.keys(PROPORCOES) as PoseDaIlustracao[]

/**
 * Larguras em pixels:
 *
 * - `pp` (44): topo das telas de entrada e chat de suporte.
 * - `p` (78): ao lado do texto num recado.
 * - `m` (120): erro e blocos.
 * - `g` (170): vazio e espera longa.
 * - `gg` (220): comemoração e o lado escuro do computador.
 */
const TAMANHOS = { pp: 44, p: 78, m: 120, g: 170, gg: 220 } as const

export type TamanhoDaIlustracao = keyof typeof TAMANHOS | number

/**
 * A ilustração das telas (espaço reservado até a M0.5).
 *
 * - `movimento="entra"` (padrão): aparece com um pulinho. `"flutua"`: o pulinho e depois uma
 *   flutuação lenta. `"nenhum"`: parada. Com "reduzir movimento" no aparelho fica sempre parada
 *   (`globals.css`).
 * - `alt` vazio por padrão: enfeita um texto que já diz tudo.
 * - `prioridade` e `sombra` ficam na assinatura para as telas não mudarem quando a arte chegar.
 *
 * Nunca é indicador de estado.
 */
export function Ilustracao({
  pose,
  tamanho = 'm',
  movimento = 'entra',
  alt = '',
  sombra = false,
  className,
}: {
  pose: PoseDaIlustracao
  tamanho?: TamanhoDaIlustracao
  movimento?: 'entra' | 'flutua' | 'nenhum'
  alt?: string
  prioridade?: boolean
  sombra?: boolean
  className?: string
}) {
  const largura = typeof tamanho === 'number' ? tamanho : TAMANHOS[tamanho]
  const [w, h] = PROPORCOES[pose]
  const altura = Math.round((largura * h) / w)

  return (
    <div
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      data-pose={pose}
      className={cn(
        'border-muted-foreground/30 bg-muted block shrink-0 rounded-2xl border border-dashed select-none',
        movimento === 'entra' && 'ilustracao-entra',
        movimento === 'flutua' && 'ilustracao-flutua',
        sombra && 'shadow-sm',
        className,
      )}
      style={{ width: largura, height: altura }}
    />
  )
}
