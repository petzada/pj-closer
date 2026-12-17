'use client'

// Casca do painel do fundador (`design/telas/admin-novo.html`): no computador, a barra lateral do
// app de hoje com os 5 itens (Para fazer, Contas, Suporte, Números, Ajustes); no celular, o topo
// com a marca e a barra de baixo só com o urgente (Para fazer, Contas e Suporte). Sem a ilustração.
import type { ComponentType } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  ChartColumnIcon,
  ListChecksIcon,
  LogOutIcon,
  MessageCircleIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from 'lucide-react'

import { Logo } from '@/components/base/logo'
import { iniciais } from '@/components/base/menu-do-usuario'
import { cn } from '@/lib/utils'

type Icone = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

interface Item {
  href: string
  rotulo: string
  icone: Icone
  /** Ícone na barra de baixo do celular, quando muda (Contas vira a lupa). */
  iconeNoCelular?: Icone
  /** Vai para a barra de baixo do celular. */
  noCelular: boolean
}

export const ITENS_DO_PAINEL: Item[] = [
  { href: '/admin', rotulo: 'Para fazer', icone: ListChecksIcon, noCelular: true },
  {
    href: '/admin/contas',
    rotulo: 'Contas',
    icone: UsersIcon,
    iconeNoCelular: SearchIcon,
    noCelular: true,
  },
  { href: '/admin/suporte', rotulo: 'Suporte', icone: MessageCircleIcon, noCelular: true },
  { href: '/admin/numeros', rotulo: 'Números', icone: ChartColumnIcon, noCelular: false },
  { href: '/admin/ajustes', rotulo: 'Ajustes', icone: SlidersHorizontalIcon, noCelular: false },
]

/** O item do menu que corresponde ao endereço atual. */
export function itemAtivo(caminho: string, href: string): boolean {
  if (href === '/admin') return caminho === '/admin'
  return caminho === href || caminho.startsWith(`${href}/`)
}

export interface Contadores {
  /** Linhas da fila "Para fazer". */
  paraFazer: number
  /** Conversas de suporte esperando o fundador. */
  suporte: number
}

function contadorDo(href: string, contadores: Contadores): number {
  if (href === '/admin') return contadores.paraFazer
  if (href === '/admin/suporte') return contadores.suporte
  return 0
}

function textoDoContador(total: number): string {
  return total > 99 ? '99+' : String(total)
}

function fraseDoContador(href: string, total: number): string {
  return href === '/admin/suporte'
    ? `: ${total} ${total === 1 ? 'espera você' : 'esperam você'}`
    : `: ${total} ${total === 1 ? 'item' : 'itens'}`
}

/** A barra lateral do computador (de `lg` para cima). */
export function LateralDoPainel({
  contadores,
  nome,
}: {
  contadores: Contadores
  /** Nome do fundador, no pé da barra. */
  nome: string
}) {
  const caminho = usePathname()
  return (
    <aside className="bg-background fixed inset-y-0 left-0 z-30 hidden w-64 flex-col gap-1 border-r px-4 py-[22px] lg:flex">
      <Link
        href="/admin"
        aria-label="Painel do fundador: ir para Para fazer"
        className="focus-visible:ring-ring mb-[22px] ml-2 inline-flex w-fit rounded-md outline-none focus-visible:ring-2"
      >
        <Logo className="text-[1.0625rem]" />
      </Link>
      <nav aria-label="Painel do fundador" className="flex flex-1 flex-col gap-1">
        {ITENS_DO_PAINEL.map((item) => {
          const ativo = itemAtivo(caminho, item.href)
          const total = contadorDo(item.href, contadores)
          const Icone = item.icone
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={ativo ? 'page' : undefined}
              className={cn(
                'focus-visible:ring-ring flex h-11 items-center gap-3 rounded-xl px-3 font-semibold outline-none focus-visible:ring-2',
                ativo
                  ? 'bg-pedra text-foreground'
                  : 'text-muted-foreground hover:bg-pedra/60 hover:text-foreground',
              )}
            >
              <Icone aria-hidden className="size-[22px] shrink-0" />
              <span className="min-w-0 flex-1 truncate">{item.rotulo}</span>
              {total > 0 ? (
                <span className="bg-ouro text-ouro-tinta grid h-6 min-w-6 place-items-center rounded-full px-[7px] text-xs font-bold tabular-nums">
                  <span aria-hidden="true">{textoDoContador(total)}</span>
                  <span className="sr-only">{fraseDoContador(item.href, total)}</span>
                </span>
              ) : null}
            </Link>
          )
        })}
        <div className="mt-auto flex flex-col gap-1">
          <Link
            href="/inicio"
            className="text-muted-foreground hover:bg-pedra/60 hover:text-foreground focus-visible:ring-ring flex h-11 items-center gap-3 rounded-xl px-3 font-semibold outline-none focus-visible:ring-2"
          >
            <LogOutIcon aria-hidden className="size-[22px] shrink-0" />
            Voltar ao app
          </Link>
          <p className="text-muted-foreground flex h-11 items-center gap-3 px-3 font-semibold">
            <UsersIcon aria-hidden className="size-[22px] shrink-0" />
            <span className="min-w-0 truncate">{nome}</span>
          </p>
        </div>
      </nav>
    </aside>
  )
}

/** O topo do celular: a marca e as iniciais do fundador (que voltam ao app). */
export function TopoDoPainelNoCelular({ nome }: { nome: string }) {
  return (
    <header className="bg-background sticky top-0 z-30 flex h-16 items-center px-[18px] lg:hidden [body:has([data-tela-cheia])_&]:hidden">
      <Link
        href="/admin"
        aria-label="Painel do fundador: ir para Para fazer"
        className="focus-visible:ring-ring mr-auto rounded-md outline-none focus-visible:ring-2"
      >
        <Logo className="text-[1.0625rem]" />
      </Link>
      <Link
        href="/inicio"
        aria-label={`${nome}: voltar ao app`}
        className="bg-pedra focus-visible:ring-ring grid size-11 place-items-center rounded-full text-sm font-bold outline-none focus-visible:ring-2"
      >
        {iniciais(nome)}
      </Link>
    </header>
  )
}

/**
 * A barra de baixo do celular: Para fazer, Contas (a busca) e Suporte. O ativo abre o nome numa
 * pílula petróleo. Some com o teclado aberto e com uma conversa aberta (`data-tela-cheia`).
 */
export function BarraDoPainelNoCelular({ contadores }: { contadores: Contadores }) {
  const caminho = usePathname()
  return (
    <div className="teclado-aberto:hidden fixed inset-x-0 bottom-0 z-30 lg:hidden [body:has([data-tela-cheia])_&]:hidden">
      <nav aria-label="Painel do fundador" className="bg-card border-t">
        <ul className="mx-auto flex max-w-xl items-center justify-around gap-1 px-2.5 pt-2 pb-2.5">
          {ITENS_DO_PAINEL.filter((item) => item.noCelular).map((item) => {
            const ativo = itemAtivo(caminho, item.href)
            const total = contadorDo(item.href, contadores)
            const Icone = item.iconeNoCelular ?? item.icone
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={ativo ? 'page' : undefined}
                  className={cn(
                    'focus-visible:ring-ring relative flex h-11 items-center justify-center rounded-full outline-none focus-visible:ring-2',
                    ativo
                      ? 'bg-petroleo gap-1.5 px-4 text-sm font-bold text-white'
                      : 'text-muted-foreground w-11',
                  )}
                >
                  <Icone aria-hidden className="size-[22px] shrink-0" />
                  <span className={ativo ? undefined : 'sr-only'}>{item.rotulo}</span>
                  {total > 0 ? (
                    <span
                      className={cn(
                        'bg-ouro text-ouro-tinta grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-xs font-bold tabular-nums',
                        !ativo && 'absolute -top-0.5 -right-2',
                      )}
                    >
                      <span aria-hidden="true">{textoDoContador(total)}</span>
                      <span className="sr-only">{fraseDoContador(item.href, total)}</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
      <div aria-hidden="true" className="bg-card h-[env(safe-area-inset-bottom)]" />
    </div>
  )
}
