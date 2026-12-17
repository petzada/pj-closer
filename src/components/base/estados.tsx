import type { ReactNode } from 'react'
import { LoaderCircleIcon, TriangleAlertIcon, type LucideIcon } from 'lucide-react'

import { Simbolo } from '@/components/base/logo'
import { Ilustracao, type PoseDaIlustracao } from '@/components/base/ilustracao'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

const CLASSES_DO_QUADRO = 'flex flex-col items-center rounded-2xl px-6 py-10 text-center sm:py-14'

/**
 * Estado vazio: a tela (ou a lista) ainda não tem nada. Diga o que vai aparecer ali e ofereça o
 * próximo passo em `acao` (um botão ou link). Sem `icone`, mostra o símbolo da marca.
 *
 * `ilustracao`: o vazio que abre a tela (primeiro uso de Conversas, Campanhas, Sites, Recém-abertas,
 * Funil e Buscar sem resultado) troca a bolha pela assistente dormindo, flutuando devagar
 * (`design/telas/ilustracao-no-app.html`, quadro 04). Aba ou filtro vazio fica com o ícone (quadro 05).
 * Outra pose no lugar de `true` só onde a folha pede (a página não encontrada: `"espiando"`).
 *
 *   <EstadoVazio
 *     icone={MegaphoneIcon}
 *     titulo="Você ainda não tem campanhas"
 *     descricao="Busque empresas e escolha quais o PJ Closer deve abordar."
 *     acao={<Link href="/buscar" className={buttonVariants()}>Buscar empresas</Link>}
 *   />
 */
export function EstadoVazio({
  icone: Icone,
  titulo,
  descricao,
  acao,
  ilustracao = false,
  className,
}: {
  icone?: LucideIcon
  ilustracao?: boolean | PoseDaIlustracao
  titulo: ReactNode
  descricao?: ReactNode
  acao?: ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="estado-vazio"
      className={cn('flex flex-col items-center px-2 py-10 text-center', className)}
    >
      {/* Sem caixa: uma bolha de pedra (ou a assistente), o título e a saída na largura toda. */}
      {ilustracao ? (
        <Ilustracao
          pose={ilustracao === true ? 'dormindo' : ilustracao}
          tamanho={150}
          movimento="flutua"
          sombra
          className="mb-3.5"
        />
      ) : (
        <span className="bg-pedra mb-4 flex size-18 items-center justify-center rounded-full">
          {Icone ? <Icone aria-hidden="true" className="size-8" /> : <Simbolo className="size-9" />}
        </span>
      )}
      <h2 className="text-xl">{titulo}</h2>
      {descricao ? (
        <p className="text-muted-foreground mt-1.5 max-w-md text-base">{descricao}</p>
      ) : null}
      {acao ? <div className="mt-6 grid w-full max-w-sm gap-2 *:w-full">{acao}</div> : null}
    </div>
  )
}

/**
 * Estado de erro: não deu para carregar ou fazer algo. Fale o que houve em palavras simples (sem
 * código de erro) e passe `aoTentarDeNovo` quando repetir resolver. Com `aoTentarDeNovo`, quem
 * usa precisa ser um componente de navegador. A assistente preocupada fica no lugar do ícone
 * (`design/telas/ilustracao-no-app.html`, quadro 07). `ilustracao={false}` volta ao triângulo: o painel do
 * fundador (`/admin`) não tem ilustração (decisão do fundador, 10/12/2026).
 */
export function EstadoDeErro({
  titulo = 'Não conseguimos carregar isto',
  descricao = 'Pode ser a sua internet ou um problema do nosso lado. Tente de novo em instantes.',
  aoTentarDeNovo,
  acao,
  ilustracao = true,
  className,
}: {
  titulo?: ReactNode
  descricao?: ReactNode
  aoTentarDeNovo?: () => void
  /** A assistente preocupada no lugar do triângulo. Desligue no painel do fundador. */
  ilustracao?: boolean
  /** Outra saída, no lugar ou além de tentar de novo (ex.: link para a Ajuda). */
  acao?: ReactNode
  className?: string
}) {
  return (
    <div
      role="alert"
      data-slot="estado-de-erro"
      className={cn(CLASSES_DO_QUADRO, 'bg-perigo-claro', className)}
    >
      {ilustracao ? (
        <Ilustracao pose="preocupada" tamanho="m" sombra className="mb-3" />
      ) : (
        <span className="bg-card text-perigo mb-4 flex size-16 items-center justify-center rounded-full">
          <TriangleAlertIcon aria-hidden="true" className="size-8" />
        </span>
      )}
      <h2>{titulo}</h2>
      {descricao ? (
        <p className="text-muted-foreground mt-1.5 max-w-md text-base">{descricao}</p>
      ) : null}
      {aoTentarDeNovo || acao ? (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {aoTentarDeNovo ? (
            <Button variant="branco" onClick={aoTentarDeNovo}>
              Tentar de novo
            </Button>
          ) : null}
          {acao}
        </div>
      ) : null}
    </div>
  )
}

/** Carregando genérico, com texto. Para listas e painéis prefira os esqueletos abaixo. */
export function Carregando({
  texto = 'Carregando…',
  className,
}: {
  texto?: string
  className?: string
}) {
  return (
    <div
      role="status"
      data-slot="carregando"
      className={cn(
        'text-muted-foreground flex flex-col items-center justify-center gap-3 px-6 py-16 text-center text-base',
        className,
      )}
    >
      <LoaderCircleIcon aria-hidden="true" className="text-foreground size-8 animate-spin" />
      {texto}
    </div>
  )
}

/**
 * Esqueletos: blocos na cor pedra, do tamanho e com o canto dos blocos que vão chegar. A casca
 * aparece na hora; só o miolo fica em esqueleto.
 */

/** Um bloco de esqueleto. `className` dá a altura e o canto (o padrão é o do cartão: 20 px). */
export function EsqueletoDeBloco({ className }: { className?: string }) {
  return <Skeleton className={cn('h-28 rounded-xl', className)} />
}

/**
 * Esqueleto de uma tela inteira, para o `loading.tsx`: um bloco de destaque, um bloco menor e uma
 * linha. Use quando a tela ainda não tem um esqueleto próprio com os tamanhos certos.
 */
export function EsqueletoDeTela({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Carregando" className={cn('grid gap-3', className)}>
      <EsqueletoDeBloco className="h-[150px] rounded-2xl" />
      <EsqueletoDeBloco className="rounded-2xl" />
      <EsqueletoDeBloco className="h-16" />
    </div>
  )
}

/** Esqueleto de uma lista (conversas, empresas, campanhas) enquanto os dados chegam. */
export function EsqueletoDeLista({
  linhas = 5,
  className,
}: {
  linhas?: number
  className?: string
}) {
  return (
    <div role="status" aria-label="Carregando" className={cn('grid gap-2', className)}>
      {Array.from({ length: linhas }, (_, i) => (
        <EsqueletoDeBloco key={i} className="h-[4.5rem]" />
      ))}
    </div>
  )
}
