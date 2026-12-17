// Peças pequenas que mais de uma tela usa (DESIGN.md, "Fundações" e "Registro de decisões"). Ficam
// aqui para Início, Conversas, Buscar, Campanhas, Número, Suporte e onboarding desenharem a mesma
// barra de progresso, a mesma ficha e o mesmo balão. Guia: `README.md`, "Peças das telas".
import type { ComponentProps, ReactNode } from 'react'
import { ArrowUpIcon, ChevronDownIcon, LoaderCircleIcon } from 'lucide-react'

import { FOCO_DE_CONTROLE } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Barra de progresso: trilho de 10 px e preenchimento em ouro. `sobre="escuro"` dentro de um bloco
 * escuro (trilho branco translúcido); o padrão é o trilho de pedra. `rotulo` diz do que é o
 * progresso para o leitor de tela ("Envios de hoje").
 */
export function BarraDeProgresso({
  valor,
  maximo = 100,
  rotulo,
  sobre = 'claro',
  className,
}: {
  valor: number
  maximo?: number
  rotulo: string
  sobre?: 'claro' | 'escuro'
  className?: string
}) {
  const parte = maximo > 0 ? Math.min(1, Math.max(0, valor / maximo)) : 0
  return (
    <div
      role="progressbar"
      aria-label={rotulo}
      aria-valuemin={0}
      aria-valuemax={maximo}
      aria-valuenow={Math.min(maximo, Math.max(0, valor))}
      data-slot="barra-de-progresso"
      className={cn(
        'h-2.5 overflow-hidden rounded-full',
        sobre === 'escuro' ? 'bg-white/16' : 'bg-pedra',
        className,
      )}
    >
      <div className="bg-ouro h-full rounded-full" style={{ width: `${parte * 100}%` }} />
    </div>
  )
}

/**
 * Ficha: pílula de 44 px em pedra. É atalho (as ações acima do campo da conversa), sugestão de
 * resposta (onboarding) ou filtro. `escolhida` deixa em petróleo com texto branco e marca
 * `aria-pressed`; use só quando a ficha liga e desliga.
 */
export function Ficha({
  escolhida,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & { escolhida?: boolean }) {
  return (
    <button
      type="button"
      data-slot="ficha"
      aria-pressed={escolhida}
      className={cn(
        'inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-base font-semibold whitespace-nowrap select-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
        escolhida ? 'bg-petroleo text-white' : 'bg-pedra text-foreground active:brightness-95',
        FOCO_DE_CONTROLE,
        className,
      )}
      {...props}
    />
  )
}

/** Fileira de fichas que rola de lado no celular, sem barra de rolagem à vista. */
export function Fichas({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="fichas"
      className={cn(
        '-mx-4.5 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4.5 py-1 [&::-webkit-scrollbar]:hidden',
        className,
      )}
      {...props}
    />
  )
}

const BALAO = {
  // Quem está do outro lado (a empresa; no suporte, quem atende): branco com contorno, à esquerda.
  empresa: 'bg-card self-start rounded-bl-md border',
  // O que o PJ Closer escreveu em seu nome: pedra, à direita.
  'pj-closer': 'bg-pedra self-end rounded-br-md',
  // O que você mesmo escreveu: petróleo, à direita.
  voce: 'bg-petroleo self-end rounded-br-md text-white',
} as const

/**
 * Balão de mensagem. `de`: `empresa` (branco com contorno, à esquerda), `pj-closer` (pedra, à
 * direita) ou `voce` (petróleo, à direita). `falhou` marca a mensagem que não saiu. `rodape` é a
 * linha pequena de baixo (hora, "Não enviada"). O pai é uma coluna flex (`flex flex-col gap-2`).
 */
export function Balao({
  de,
  falhou = false,
  rodape,
  className,
  children,
  ...props
}: ComponentProps<'div'> & { de: keyof typeof BALAO; falhou?: boolean; rodape?: ReactNode }) {
  return (
    <div
      data-slot="balao"
      data-de={de}
      className={cn(
        // `wrap-anywhere` (e não `break-words`) entra na conta da largura mínima: sem ele, um link ou uma
        // palavra comprida alarga o balão além da tela e a conversa rola para o lado.
        'max-w-[84%] min-w-0 rounded-[1.25rem] px-3.5 py-2.5 wrap-anywhere whitespace-pre-wrap',
        BALAO[de],
        falhou && 'bg-perigo-claro text-perigo',
        className,
      )}
      {...props}
    >
      {children}
      {rodape ? (
        <span
          className={cn(
            'mt-1 block text-sm',
            falhou
              ? 'font-semibold'
              : de === 'voce'
                ? 'text-petroleo-apoio'
                : 'text-muted-foreground',
          )}
        >
          {rodape}
        </span>
      ) : null}
    </div>
  )
}

const MARCO = {
  ouro: 'bg-ouro text-ouro-tinta',
  neutro: 'bg-pedra text-foreground',
  sucesso: 'bg-sucesso-claro text-sucesso',
} as const

/**
 * Marco no meio da conversa: pílula centralizada. `ouro` no ponto em que o PJ Closer passou a
 * conversa para você; `neutro` para data e mudança de situação; `sucesso` para a venda fechada.
 */
export function Marco({
  tom = 'neutro',
  className,
  ...props
}: ComponentProps<'p'> & { tom?: keyof typeof MARCO }) {
  return (
    <p
      data-slot="marco"
      className={cn(
        'my-1.5 self-center rounded-full px-3.5 py-1.5 text-center text-sm font-semibold',
        MARCO[tom],
        className,
      )}
      {...props}
    />
  )
}

/**
 * Campo de mensagem em pílula com o enviar redondo (48 px, petróleo; apagado em pedra enquanto não
 * há o que enviar). É o rodapé da conversa e do chat de suporte. O `<form>` é do chamador:
 *
 *   <form onSubmit={enviar}>
 *     <CampoDeMensagem value={texto} onChange={...} rotulo="Mensagem" enviando={enviando} />
 *   </form>
 *
 * Cresce até cinco linhas; "Enter" quebra a linha no celular (quem decide o atalho é a tela).
 */
export function CampoDeMensagem({
  rotulo,
  rotuloDoEnviar = 'Enviar',
  enviando = false,
  podeEnviar,
  className,
  value,
  ...props
}: Omit<ComponentProps<'textarea'>, 'className'> & {
  /** Nome do campo para o leitor de tela. */
  rotulo: string
  rotuloDoEnviar?: string
  enviando?: boolean
  /** Por padrão, dá para enviar quando o campo tem texto. */
  podeEnviar?: boolean
  className?: string
}) {
  const temTexto = typeof value === 'string' && value.trim() !== ''
  const liberado = (podeEnviar ?? temTexto) && !enviando
  return (
    <div data-slot="campo-de-mensagem" className={cn('flex items-end gap-2', className)}>
      <textarea
        aria-label={rotulo}
        rows={1}
        value={value}
        className="border-input bg-card placeholder:text-muted-foreground focus-visible:border-petroleo focus-visible:ring-ouro/55 field-sizing-content max-h-36 min-h-12 flex-1 resize-none rounded-3xl border-[1.5px] px-4 py-[0.6875rem] text-base leading-snug outline-none focus-visible:ring-3 disabled:opacity-60"
        {...props}
      />
      <button
        type="submit"
        aria-label={rotuloDoEnviar}
        aria-busy={enviando || undefined}
        disabled={!liberado}
        className={cn(
          'grid size-12 shrink-0 cursor-pointer place-items-center rounded-full active:scale-[0.96] disabled:cursor-default',
          liberado || enviando ? 'bg-petroleo text-white' : 'bg-pedra text-muted-foreground',
          FOCO_DE_CONTROLE,
        )}
      >
        {enviando ? (
          <LoaderCircleIcon aria-hidden="true" className="size-5 animate-spin" />
        ) : (
          <ArrowUpIcon aria-hidden="true" className="size-6" />
        )}
      </button>
    </div>
  )
}

/**
 * Rodapé fixo da ação principal ("Abordar as 38", "Continuar" no onboarding): branco, com um fio
 * em cima, colado no fundo da tela e com a faixa da área segura embaixo.
 *
 * Dentro da casca, ponha também `data-tela-cheia` num elemento da tela: a barra de baixo sai e o
 * rodapé fica no lugar dela (nada flutua por cima de nada). Reserve o espaço no fim do conteúdo
 * com `pb-28`.
 */
export function RodapeDaAcao({ className, children, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="rodape-da-acao"
      className="bg-card fixed inset-x-0 bottom-0 z-30 border-t lg:left-64"
      {...props}
    >
      <div className={cn('mx-auto flex max-w-xl flex-col gap-2 px-4.5 py-3', className)}>
        {children}
      </div>
      <div aria-hidden="true" className="h-[env(safe-area-inset-bottom)]" />
    </div>
  )
}

/**
 * Números lado a lado, o número em cima e o rótulo embaixo (as respostas e os envios de uma
 * campanha, o resumo do Início). Dentro de um bloco escuro; `ouro` destaca o que pede o olho.
 */
export function NumerosDoBloco({
  itens,
  className,
}: {
  itens: { valor: ReactNode; rotulo: string; ouro?: boolean }[]
  className?: string
}) {
  return (
    <dl data-slot="numeros-do-bloco" className={cn('flex gap-5', className)}>
      {itens.map((item) => (
        <div key={item.rotulo} className="flex min-w-0 flex-col-reverse">
          <dt className="text-petroleo-apoio text-sm">{item.rotulo}</dt>
          <dd
            className={cn(
              'text-2xl leading-tight font-extrabold tabular-nums',
              item.ouro && 'text-ouro',
            )}
          >
            {item.valor}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Vaga livre: espaço tracejado no lugar de um bloco que ainda não existe (campanha em foco). */
export function VagaLivre({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="vaga-livre"
      className={cn(
        'text-muted-foreground rounded-2xl border-[1.5px] border-dashed border-[#b7c2c2] p-4.5 text-center',
        className,
      )}
      {...props}
    />
  )
}

/**
 * Sanfona: pergunta que abre a resposta (dúvidas do Suporte e da página pública). Linhas separadas
 * por fio; uma lista delas vai dentro de `<div className="divide-y">`.
 */
export function Sanfona({
  pergunta,
  className,
  children,
  ...props
}: Omit<ComponentProps<'details'>, 'title'> & { pergunta: ReactNode }) {
  return (
    <details data-slot="sanfona" className={cn('group/sanfona', className)} {...props}>
      <summary className="focus-visible:ring-ring flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg py-3 font-semibold outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{pergunta}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-5 shrink-0 transition-transform group-open/sanfona:rotate-180"
        />
      </summary>
      <div className="text-muted-foreground pb-4">{children}</div>
    </details>
  )
}
