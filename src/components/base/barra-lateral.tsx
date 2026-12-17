'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { SituacaoDoNumero, type EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { Fio } from '@/components/base/linha-de-lista'
import { Logo } from '@/components/base/logo'
import { MenuDoUsuario, type UsuarioDaCasca } from '@/components/base/menu-do-usuario'
import {
  itemEstaAtivo,
  itensDaLateral,
  NAVEGACAO,
  textoDoSelo,
  type ItemDeNavegacao,
} from '@/components/base/navegacao'
import { PontoDoSuporte } from '@/components/base/ponto-do-suporte'
import {
  SeletorDeVendedorNaLateral,
  type VendedoresDaCasca,
} from '@/components/base/seletor-de-vendedor'
import { cn } from '@/lib/utils'

function ItemDaLateral({
  item,
  caminho,
  children,
}: {
  item: ItemDeNavegacao
  caminho: string
  /** O que vai à direita do nome (selo, bolinha do número). */
  children?: React.ReactNode
}) {
  const ativo = itemEstaAtivo(item, caminho)
  const Icone = item.icone
  return (
    <Link
      href={item.href}
      aria-current={ativo ? 'page' : undefined}
      className={cn(
        'focus-visible:ring-ring flex h-11 items-center gap-3 rounded-md px-2.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        ativo
          ? 'bg-primary font-semibold text-white'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted',
      )}
    >
      <Icone aria-hidden="true" className="size-6 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{item.rotulo}</span>
      {children}
    </Link>
  )
}

/**
 * O vão que sobra entre o menu e o Suporte: existe para o Suporte ficar no pé, e nunca some de
 * todo (`min-h-4`): é o respiro entre o menu e o Suporte na janela baixa.
 */
function Vao() {
  return <div data-slot="vao" className="flex min-h-4 flex-1" />
}

/**
 * Navegação do computador: a barra de baixo vira coluna fixa à esquerda, com os nomes sempre à
 * vista. "Número" fica no menu, logo abaixo de "Conversas"; no pé ficam o Suporte e a conta, nessa
 * ordem; não existe "Mais". A escolha da fonte da busca (Google Maps ou empresas recém-abertas) fica
 * na tela Buscar, não no menu.
 */
export function BarraLateral({
  usuario,
  estadoDoNumero,
  esperamVoce = 0,
  vendedores,
}: {
  usuario: UsuarioDaCasca
  /** O estado do número do vendedor atual. */
  estadoDoNumero: EstadoDoNumero | null
  /** Os vendedores da conta: o seletor fica embaixo da marca. */
  vendedores?: VendedoresDaCasca
  /** Quantas conversas esperam a resposta do usuário (o selo de ouro em Conversas). */
  esperamVoce?: number
}) {
  const caminho = usePathname()
  const itens = itensDaLateral()
  const suporte = NAVEGACAO.find((item) => item.href === '/ajuda')

  return (
    <aside className="bg-card fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r px-3 py-4.5 lg:flex">
      <Link
        href="/inicio"
        aria-label="PJ Closer: ir para o início"
        className="focus-visible:ring-ring mb-3 flex h-11 items-center rounded-md px-2.5 outline-none focus-visible:ring-2"
      >
        <Logo className="text-[1.0625rem]" />
      </Link>

      {vendedores ? <SeletorDeVendedorNaLateral vendedores={vendedores} /> : null}

      {/* Só encolhe (e rola) se o próprio menu não couber na janela: o vão cede antes. */}
      <nav aria-label="Principal" className="min-h-0 overflow-y-auto">
        <ul className="grid gap-1">
          {itens.map((item) => (
            <li key={item.href}>
              <ItemDaLateral item={item} caminho={caminho}>
                {item.href === '/conversas' && esperamVoce > 0 ? (
                  <span
                    data-slot="selo-de-quem-espera"
                    className="bg-ouro text-ouro-tinta grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-xs leading-none font-extrabold"
                  >
                    <span aria-hidden="true">{textoDoSelo(esperamVoce)}</span>
                    <span className="sr-only">
                      {esperamVoce === 1 ? ': 1 espera você' : `: ${esperamVoce} esperam você`}
                    </span>
                  </span>
                ) : item.href === '/numero' ? (
                  <SituacaoDoNumero
                    estado={estadoDoNumero}
                    prefixo=": "
                    className="text-muted-foreground in-[[aria-current=page]]:text-petroleo-apoio text-sm font-normal"
                  />
                ) : null}
              </ItemDaLateral>
            </li>
          ))}
        </ul>
      </nav>

      <Vao />

      {suporte ? (
        <nav aria-label="Suporte" className="shrink-0">
          <ItemDaLateral item={suporte} caminho={caminho}>
            <PontoDoSuporte prefixo=": " />
          </ItemDaLateral>
        </nav>
      ) : null}

      <Fio className="mx-2.5 my-2" />
      <MenuDoUsuario usuario={usuario} />
    </aside>
  )
}
