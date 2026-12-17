import type { ReactNode } from 'react'
import Link from 'next/link'

import { BarraInferior } from '@/components/base/barra-inferior'
import { BarraLateral } from '@/components/base/barra-lateral'
import { IndicadorDoNumero, type EstadoDoNumero } from '@/components/base/indicador-do-numero'
import { Logo } from '@/components/base/logo'
import { SeletorDeVendedor, type VendedoresDaCasca } from '@/components/base/seletor-de-vendedor'
import { FaixaSemConexao } from '@/components/base/faixa-sem-conexao'
import type { UsuarioDaCasca } from '@/components/base/menu-do-usuario'
import { VigiaDoTeclado } from '@/components/base/vigia-do-teclado'
import { cn } from '@/lib/utils'

/**
 * Casca da área logada.
 *
 * - Celular: no topo só a marca e a pílula do vendedor atual (bolinha do estado, nome e seta, que
 *   abre "Seus vendedores"; decisões, seção 16); embaixo, a barra de cinco itens
 *   (o quinto, "Mais", abre a folha com a conta, o número e o suporte).
 * - Computador: a barra vira lateral, com os nomes sempre à vista, "Número" no menu (abaixo de
 *   "Conversas") e, no pé, o Suporte e a conta; o cabeçalho sai e o seletor de vendedor fica
 *   embaixo da marca.
 *
 * Quem monta é só `src/app/(app)/layout.tsx`. As páginas entram em `children` e começam por
 * <Pagina> (que é o <main> da tela). Uma faixa de aviso (`FaixaDeAviso`) posta antes da <Pagina>
 * fica colada embaixo do cabeçalho.
 *
 * Conversa aberta no celular (abaixo de `md`): a tela de conversas marca a conversa com
 * `data-slot="conversa-em-tela-cheia"` e ela toma a tela inteira, como no WhatsApp. Enquanto o
 * marcador existir, o cabeçalho e a barra de baixo saem (por CSS, sem estado compartilhado).
 */
const SOME_COM_A_CONVERSA_ABERTA =
  'max-md:group-has-[[data-slot=conversa-em-tela-cheia]]/casca:hidden'

export function Casca({
  usuario,
  estadoDoNumero,
  esperamVoce = 0,
  vendedores,
  faixaNoTopo,
  children,
}: {
  usuario: UsuarioDaCasca
  /** Estado do número do vendedor atual; `null` enquanto nenhum número foi conectado. */
  estadoDoNumero: EstadoDoNumero | null
  /** Os vendedores da conta e o atual. Sem eles, o cabeçalho mostra só a pílula do número. */
  vendedores?: VendedoresDaCasca
  /** Quantas conversas esperam a resposta do usuário: o selo de ouro em "Conversas". */
  esperamVoce?: number
  /** Faixa por cima do cabeçalho, na coluna do conteúdo. */
  faixaNoTopo?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="group/casca min-h-dvh lg:pl-64">
      <VigiaDoTeclado />
      <a
        href="#conteudo"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-full px-5 py-3 font-semibold focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Pular para o conteúdo
      </a>

      <BarraLateral
        usuario={usuario}
        estadoDoNumero={estadoDoNumero}
        esperamVoce={esperamVoce}
        vendedores={vendedores}
      />

      {faixaNoTopo}

      {/* Sem linha embaixo: o que separa é o conteúdo (ou a faixa de aviso colada nele). A altura
          (`h-16`) é a que as telas de largura `cheia` descontam. */}
      <header
        className={cn(
          'bg-background sticky top-0 z-20 flex h-16 items-center gap-2 px-4.5 sm:px-6 lg:hidden',
          SOME_COM_A_CONVERSA_ABERTA,
        )}
      >
        <Link
          href="/inicio"
          aria-label="PJ Closer: ir para o início"
          className="focus-visible:ring-ring mr-auto inline-flex h-11 shrink-0 items-center rounded-md outline-none focus-visible:ring-2"
        >
          <Logo className="text-[1.0625rem]" />
        </Link>
        {vendedores ? (
          <SeletorDeVendedor vendedores={vendedores} />
        ) : (
          <IndicadorDoNumero estado={estadoDoNumero} />
        )}
      </header>

      <FaixaSemConexao />

      {/* O espaço de baixo deixa a barra do celular sem cobrir o fim da página. */}
      <div
        id="conteudo"
        tabIndex={-1}
        className="pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none lg:pb-0"
      >
        {children}
      </div>

      {/* A barra é fixa: o invólucro só existe para ela sair junto com o cabeçalho. */}
      <div className={SOME_COM_A_CONVERSA_ABERTA}>
        <BarraInferior
          usuario={usuario}
          estadoDoNumero={estadoDoNumero}
          esperamVoce={esperamVoce}
        />
      </div>
    </div>
  )
}
