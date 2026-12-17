// Peças do painel do fundador redesenhado (`design/telas/admin-novo.html`), no visual do app de
// hoje (tokens de `globals.css`) e sem a ilustração. Só mostram o que recebem: quem lê os dados é o
// `page.tsx` de cada rota.
import type { ComponentType, ReactNode } from 'react'
import Link from 'next/link'
import { MonitorIcon, TriangleAlertIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Título da tela com o que fica preso a ele à direita (filtros, período, "Ações"). */
export function Cabeca({
  titulo,
  apoio,
  direita,
  className,
}: {
  titulo: ReactNode
  /** Texto curto ao lado do título ("15 itens, do mais antigo para o mais novo"). */
  apoio?: ReactNode
  direita?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2', className)}>
      <h1 className="text-[1.625rem] leading-tight font-bold tracking-[-0.01em]">{titulo}</h1>
      {apoio ? <span className="text-muted-foreground">{apoio}</span> : null}
      {direita ? <div className="flex items-center gap-2 lg:ml-auto">{direita}</div> : null}
    </div>
  )
}

/** Título de uma seção de Ajustes com a frase do que ela faz. */
export function CabecaDaSecao({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div>
      <h2 className="text-lg font-bold">{titulo}</h2>
      {children ? <p className="text-muted-foreground mt-0.5">{children}</p> : null}
    </div>
  )
}

export type TomDoSelo = 'neutro' | 'ouro' | 'sucesso' | 'atencao' | 'perigo' | 'escuro' | 'branco'

const SELO: Record<TomDoSelo, string> = {
  neutro: 'bg-pedra text-foreground',
  ouro: 'bg-ouro-claro text-ouro-tinta',
  sucesso: 'bg-sucesso-claro text-sucesso',
  atencao: 'bg-atencao-claro text-atencao',
  perigo: 'bg-perigo-claro text-perigo',
  escuro: 'bg-petroleo text-white',
  branco: 'bg-white text-foreground',
}

/** Selo em pílula de 28 px (tipo da linha da fila, Fundador, Teste, Isenta, Pago). */
export function Selo({
  tom = 'neutro',
  className,
  children,
}: {
  tom?: TomDoSelo
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex h-7 shrink-0 items-center rounded-full px-[11px] text-sm font-semibold whitespace-nowrap',
        SELO[tom],
        className,
      )}
    >
      {children}
    </span>
  )
}

export type CorDoSinal = 'verde' | 'ambar' | 'vermelho' | 'cinza'

const SINAL: Record<CorDoSinal, string> = {
  verde: 'bg-sinal-verde',
  ambar: 'bg-sinal-ambar',
  vermelho: 'bg-sinal-vermelho',
  cinza: 'bg-sinal-cinza',
}

/** Bolinha colorida e o estado ao lado ("Conectado", "Pausado até 11/12"). */
export function Sinal({
  cor,
  className,
  children,
}: {
  cor: CorDoSinal
  className?: string
  children: ReactNode
}) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <i aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', SINAL[cor])} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

/** Recado de estado vazio: o ícone na bolha, o título, uma frase e, quando há, a saída. */
export function Vazio({
  icone: Icone,
  titulo,
  ok = false,
  acao,
  className,
  children,
}: {
  icone: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  titulo: string
  /** Bolha verde: o vazio é uma boa notícia ("Nada para fazer agora"). */
  ok?: boolean
  acao?: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <div className={cn('flex flex-col items-center px-2 pt-9 pb-2 text-center', className)}>
      <span
        className={cn(
          'mb-3.5 grid size-16 place-items-center rounded-full',
          ok ? 'bg-sucesso-claro text-sucesso' : 'bg-pedra text-foreground',
        )}
      >
        <Icone aria-hidden className="size-[22px]" />
      </span>
      <h2 className="text-xl font-bold">{titulo}</h2>
      {children ? <p className="text-muted-foreground mt-1.5 max-w-[440px]">{children}</p> : null}
      {acao ? <div className="mt-5">{acao}</div> : null}
    </div>
  )
}

/** Recado vermelho de erro da tela, com a saída. */
export function RecadoDeErro({
  titulo,
  acao,
  children,
}: {
  titulo: string
  acao?: ReactNode
  children: ReactNode
}) {
  return (
    <div
      role="alert"
      className="bg-perigo-claro flex items-start gap-3.5 rounded-[20px] px-[22px] py-5"
    >
      <TriangleAlertIcon aria-hidden className="text-perigo size-[22px] shrink-0" />
      <div>
        <p className="text-perigo font-bold">{titulo}</p>
        <p className="mt-1">{children}</p>
        {acao ? <div className="mt-3.5">{acao}</div> : null}
      </div>
    </div>
  )
}

/** Pílulas de filtro em links (filtros de Contas, período de Números). */
export function Pilulas({
  rotulo,
  itens,
  className,
}: {
  rotulo: string
  itens: { href: string; rotulo: ReactNode; ativo: boolean }[]
  className?: string
}) {
  return (
    <nav aria-label={rotulo} className={cn('flex flex-wrap gap-2', className)}>
      {itens.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.ativo ? 'true' : undefined}
          className={cn(
            'focus-visible:ring-ring inline-flex h-10 items-center gap-1.5 rounded-full px-4 font-semibold whitespace-nowrap outline-none focus-visible:ring-2',
            item.ativo ? 'bg-petroleo text-white' : 'bg-pedra text-foreground hover:brightness-95',
          )}
        >
          {item.rotulo}
        </Link>
      ))}
    </nav>
  )
}

/** Abas em links, com o traço petróleo embaixo da ativa. */
export function Guias({
  rotulo,
  itens,
}: {
  rotulo: string
  itens: { href: string; rotulo: string; ativo: boolean }[]
}) {
  return (
    <nav aria-label={rotulo} className="flex gap-7 overflow-x-auto border-b">
      {itens.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.ativo ? 'page' : undefined}
          className={cn(
            'focus-visible:ring-ring -mb-px shrink-0 pb-3 font-semibold whitespace-nowrap outline-none focus-visible:ring-2',
            item.ativo
              ? 'text-foreground border-petroleo border-b-[3px]'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {item.rotulo}
        </Link>
      ))}
    </nav>
  )
}

/**
 * Números e Ajustes precisam de tela larga: abaixo de `lg` a tela mostra este recado no lugar do
 * conteúdo (quem chega por um endereço salvo no celular).
 */
export function AbraNoComputador() {
  return (
    <div className="flex min-h-[60dvh] flex-col justify-center lg:hidden">
      <Vazio
        icone={MonitorIcon}
        titulo="Abra no computador"
        className="pt-0"
        acao={
          <Link href="/admin" className={buttonVariants()}>
            Ir para Para fazer
          </Link>
        }
      >
        Números e Ajustes precisam de tela larga. No celular ficam Para fazer, Contas e Suporte.
      </Vazio>
    </div>
  )
}

/** Só de `lg` para cima (o que no celular vira "Abra no computador"). */
export function SoNoComputador({ children }: { children: ReactNode }) {
  return (
    <>
      <AbraNoComputador />
      <div className="flex flex-col gap-[22px] max-lg:hidden">{children}</div>
    </>
  )
}
