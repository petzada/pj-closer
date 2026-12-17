import { ChevronLeftIcon, CircleHelpIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { Ilustracao, type PoseDaIlustracao } from '@/components/base/ilustracao'
import { cn } from '@/lib/utils'

import { Circulo, classesDoCirculo } from './botoes'

/*
 * A estrutura das telas de entrada (Entrar, começo em conversa e Assinar), de
 * `design/telas/app.css` (`.m2`, `.dk2.solo`, `.dock.sl`, `.box`, `.mid`, `.ft`, `.m-top`, `.m-h`)
 * e dos quadros de `entrar.html`, `comecar.html` e `assinar.html`.
 */

/**
 * A raiz de toda tela de entrada: liga os tokens `--entrada-*` (escopo `[data-tela='entrada']` em
 * `globals.css`) e dá o fundo.
 *
 * - `tom="escuro"`: tela escura inteira no celular (Entrar, Pix aberto, confirmação). `"claro"`:
 *   corpo claro com o topo escuro (começo, Assinar).
 * - `doca`: o lado escuro do computador (`<Doca>`). No computador a tela vira duas colunas: a doca
 *   à esquerda e o conteúdo, sempre sobre o fundo claro, à direita. No celular a doca some.
 */
export function TelaDeEntrada({
  tom = 'claro',
  doca,
  className,
  children,
}: {
  tom?: 'claro' | 'escuro'
  doca?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div
      data-tela="entrada"
      data-tom={tom}
      className={cn(
        'group/entrada flex min-h-dvh flex-col text-base leading-[23px]',
        tom === 'escuro'
          ? 'bg-(--entrada-petroleo) text-white'
          : 'bg-(--entrada-fundo) text-(--entrada-texto)',
        doca &&
          'lg:grid lg:grid-cols-[480px_minmax(0,1fr)] lg:gap-3.5 lg:bg-(--entrada-fundo) lg:p-3.5 lg:text-(--entrada-texto)',
        className,
      )}
    >
      {doca}
      {doca ? (
        <main className="flex min-w-0 flex-1 flex-col lg:min-h-0">{children}</main>
      ) : (
        children
      )}
    </div>
  )
}

/** O lado escuro do computador: a assistente, o título e uma frase, embaixo (`.dock.sl`). */
export function Doca({
  pose,
  titulo,
  texto,
}: {
  pose: PoseDaIlustracao
  titulo: ReactNode
  texto?: ReactNode
}) {
  return (
    <aside className="sticky top-3.5 hidden h-[calc(100dvh-28px)] flex-col justify-end gap-2.5 rounded-[30px] bg-(--entrada-petroleo) p-11 text-white lg:flex">
      <Ilustracao pose={pose} tamanho="gg" prioridade className="mb-[26px]" />
      <h1 className="text-[38px] leading-[44px] font-medium tracking-[-0.02em]">{titulo}</h1>
      {texto && (
        <p className="max-w-[340px] text-base leading-6 text-(--entrada-apoio-no-escuro)">
          {texto}
        </p>
      )}
    </aside>
  )
}

/**
 * A caixa do conteúdo no computador, no meio do lado claro (`.box`). Só aparece no computador: no
 * celular ela some inteira (sem ocupar altura), e a tela do celular vai em `lg:hidden` ao lado.
 *
 * - `largura="estreita"` (400 px): Entrar.
 * - `"larga"` (520 px): Assinar.
 * - `"conversa"` (520 px, altura inteira): o começo em conversa.
 */
export function CaixaDoComputador({
  largura = 'estreita',
  className,
  children,
}: {
  largura?: 'estreita' | 'larga' | 'conversa'
  className?: string
  children: ReactNode
}) {
  return (
    <div className="hidden flex-1 place-items-center lg:grid">
      <div
        className={cn(
          'grid w-full gap-4',
          largura === 'estreita' && 'max-w-[400px]',
          largura === 'larga' && 'max-w-[520px] gap-5',
          largura === 'conversa' && 'flex h-full max-w-[520px] flex-col py-[30px]',
          className,
        )}
      >
        {children}
      </div>
    </div>
  )
}

/** Título e frase de apoio da caixa do computador ("Entrar" / "Use a sua conta do Google…"). */
export function TituloDaCaixa({ titulo, texto }: { titulo: ReactNode; texto?: ReactNode }) {
  return (
    <>
      <h2 className="text-[30px] leading-9 font-medium">{titulo}</h2>
      {texto && <p className="mb-2 text-[15px] text-(--entrada-apoio)">{texto}</p>}
    </>
  )
}

/**
 * O meio de uma tela sem topo: a assistente grande, o título e a frase, centralizados (`.mid`). O que
 * vier em `children` entra embaixo da frase (barra de espera, botão de "Já paguei"). `selo` entra
 * entre a assistente e o título (o convite em Entrar).
 */
export function MeioDaTela({
  pose,
  selo,
  titulo,
  texto,
  className,
  children,
}: {
  pose?: PoseDaIlustracao
  selo?: ReactNode
  titulo: ReactNode
  texto?: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-2 px-[34px] pb-10 text-center',
        className,
      )}
    >
      {pose && <Ilustracao pose={pose} tamanho={190} prioridade className="mb-[18px]" />}
      {selo && <div className="mb-3">{selo}</div>}
      <h1 className="text-[30px] leading-9 font-medium tracking-[-0.01em]">{titulo}</h1>
      {texto && (
        <p className="mb-[22px] text-base leading-[23px] text-(--entrada-apoio) group-data-[tom=escuro]/entrada:text-(--entrada-apoio-no-escuro)">
          {texto}
        </p>
      )}
      {children}
    </div>
  )
}

/** O pé da tela, com a ação principal embaixo e à vista (`.ft`). */
export function PeDaTela({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'grid flex-none gap-3 px-[22px] pb-[max(26px,env(safe-area-inset-bottom))]',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** O erro embaixo do botão, numa tela escura ("Não deu para entrar. Tente de novo."). */
export function ErroDoPe({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 text-center text-sm text-(--entrada-erro-no-escuro)">
      {children}
    </p>
  )
}

/** Volta: um link (`href`) ou uma ação (`aoVoltar`). */
type Voltar = { href: string; aoVoltar?: never } | { aoVoltar: () => void; href?: never }

/**
 * O topo escuro do celular com título (`.m-top.pg`, Assinar): voltar à esquerda e a assistente à direita,
 * o título, uma linha de apoio e, em `children`, as abas.
 */
export function TopoDeEntrada({
  voltar,
  pose = 'espiando',
  titulo,
  apoio,
  children,
}: {
  voltar?: Voltar
  pose?: PoseDaIlustracao
  titulo: ReactNode
  apoio?: ReactNode
  children?: ReactNode
}) {
  const classesDoVoltar = classesDoCirculo({ tom: 'contorno', tamanho: 'topo' })

  return (
    <header className="flex-none rounded-b-[44px] bg-(--entrada-petroleo) px-[26px] pt-[max(26px,env(safe-area-inset-top))] pb-[30px] text-white">
      <div className="mb-[26px] flex items-center justify-between">
        {voltar?.href ? (
          <Link href={voltar.href} aria-label="Voltar" className={classesDoVoltar}>
            <ChevronLeftIcon aria-hidden="true" />
          </Link>
        ) : voltar?.aoVoltar ? (
          <Circulo rotulo="Voltar" tom="contorno" tamanho="topo" onClick={voltar.aoVoltar}>
            <ChevronLeftIcon aria-hidden="true" />
          </Circulo>
        ) : (
          <span />
        )}
        <Ilustracao pose={pose} tamanho="pp" prioridade />
      </div>
      <h1 className="text-[28px] leading-[34px] font-medium tracking-[-0.01em]">{titulo}</h1>
      {apoio && <p className="mt-0.5 text-base text-(--entrada-apoio-no-escuro)">{apoio}</p>}
      {children}
    </header>
  )
}

/**
 * O topo da conversa com a assistente (`.m-top.cv`, começo): quem fala, o Suporte e o progresso.
 * `progresso` de 0 a 100.
 */
export function TopoDaConversa({
  progresso,
  aoPedirSuporte,
}: {
  progresso: number
  aoPedirSuporte?: () => void
}) {
  return (
    <header className="flex-none rounded-b-[34px] bg-(--entrada-petroleo) px-[22px] pt-[max(22px,env(safe-area-inset-top))] pb-5 text-white">
      <div className="mb-[18px] flex items-center justify-between">
        <span className="flex items-center gap-3">
          <Ilustracao pose="curiosa" tamanho={48} prioridade movimento="nenhum" />
          <span>
            <b className="block text-lg font-medium">Assistente</b>
            <small className="text-sm text-(--entrada-apoio-no-escuro)">do PJ Closer</small>
          </span>
        </span>
        {aoPedirSuporte && (
          <Circulo rotulo="Suporte" tom="contorno" tamanho="topo" onClick={aoPedirSuporte}>
            <CircleHelpIcon aria-hidden="true" />
          </Circulo>
        )}
      </div>
      <Progresso valor={progresso} />
    </header>
  )
}

/** O cabeçalho de uma tela escura que se fecha (`.m-h`, Pix aberto). */
export function CabecalhoEscuro({
  titulo,
  aoFechar,
}: {
  titulo: ReactNode
  aoFechar?: () => void
}) {
  return (
    <header className="flex flex-none items-center justify-between px-[26px] pt-[max(30px,env(safe-area-inset-top))] pb-[26px]">
      <h1 className="text-[30px] leading-9 font-medium">{titulo}</h1>
      {aoFechar && (
        <Circulo rotulo="Fechar" tom="contorno-forte" tamanho="grande" onClick={aoFechar}>
          <XIcon aria-hidden="true" />
        </Circulo>
      )}
    </header>
  )
}

/** Barra de progresso do começo (`.prog`): trilho escuro, avanço em ouro. */
export function Progresso({ valor, className }: { valor: number; className?: string }) {
  const limitado = Math.min(100, Math.max(0, Math.round(valor)))
  return (
    <div
      role="progressbar"
      aria-label="Andamento"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={limitado}
      className={cn('h-1 overflow-hidden rounded-full bg-(--entrada-petroleo-3)', className)}
    >
      <div
        className="h-full rounded-full bg-(--entrada-ouro) motion-safe:transition-[width] motion-safe:duration-300"
        style={{ width: `${limitado}%` }}
      />
    </div>
  )
}

/**
 * Espera sem prazo (`.load`): a barra em ouro sobre o trilho escuro. O texto da espera fica ao lado
 * ("Esperando o pagamento…"); a barra é só enfeite para o leitor de tela.
 */
export function Carregando({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'h-1.5 w-[190px] overflow-hidden rounded-full bg-(--entrada-petroleo-3)',
        className,
      )}
    >
      <div className="h-full w-[45%] rounded-full bg-(--entrada-ouro) motion-safe:animate-pulse" />
    </div>
  )
}

/** Nota pequena, centralizada, embaixo de uma ação ("Depois, R$ 119,90 por mês."). */
export function Nota({ children }: { children: ReactNode }) {
  return <p className="text-center text-sm text-(--entrada-apoio)">{children}</p>
}

/** O fundo do código do Pix (`.qr`): quadro branco de 210 px com a imagem dentro. */
export function MolduraDoQr({ children }: { children: ReactNode }) {
  return (
    <div className="mb-[22px] grid size-[210px] place-items-center overflow-hidden rounded-[26px] bg-white p-[30px]">
      {children}
    </div>
  )
}
