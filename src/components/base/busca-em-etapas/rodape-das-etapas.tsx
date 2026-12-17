'use client'

import Link from 'next/link'

import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Rodapé fixo das etapas, dentro da casca, no desenho do `RodapeDaAcao` (`pecas.tsx`): branco, com
 * um fio em cima e a faixa da área segura embaixo. "Voltar" (ou "Cancelar") em pedra à esquerda e
 * a ação de avançar, a principal, ocupando o resto. No celular a barra de navegação some enquanto
 * ele está na página (atributo `data-tela-cheia`). Deixa um espaço no fim da página para não
 * cobrir o conteúdo.
 *
 *   <RodapeDasEtapas hrefVoltar="/empresas-novas" textoVoltar="Cancelar" aoContinuar={avancar} />
 *   <RodapeDasEtapas aoVoltar={voltar} textoContinuar="Buscar empresas" continuando="Buscando…" />
 *
 * Sem `aoContinuar`, o botão envia o formulário (`formulario` é o `id` dele, se o botão estiver
 * fora do `<form>`).
 */
export function RodapeDasEtapas({
  textoVoltar = 'Voltar',
  hrefVoltar,
  aoVoltar,
  textoContinuar = 'Continuar',
  aoContinuar,
  formulario,
  continuarDesligado = false,
  continuando = false,
  className,
}: {
  textoVoltar?: string
  /** Para onde "Voltar" leva (um link). Use este ou `aoVoltar`. */
  hrefVoltar?: string
  aoVoltar?: () => void
  textoContinuar?: string
  aoContinuar?: () => void
  formulario?: string
  continuarDesligado?: boolean
  /** O botão de avançar está ocupado. Passe o verbo ("Buscando…") para ele aparecer no botão. */
  continuando?: boolean | string
  className?: string
}) {
  return (
    <>
      <div aria-hidden="true" className="h-24" />
      <div
        data-slot="rodape-das-etapas"
        // `data-tela-cheia`: no celular a barra de navegação some enquanto este rodapé está na
        // tela (ver `barra-inferior.tsx`), e ele fica no fundo, ao alcance do polegar.
        data-tela-cheia=""
        className={cn('bg-card fixed inset-x-0 bottom-0 z-30 border-t lg:left-64', className)}
      >
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-4.5 py-3 sm:px-6 lg:px-10">
          {hrefVoltar ? (
            <Link
              href={hrefVoltar}
              className={buttonVariants({ variant: 'secondary', className: 'shrink-0' })}
            >
              {textoVoltar}
            </Link>
          ) : aoVoltar ? (
            <Button type="button" variant="secondary" className="shrink-0" onClick={aoVoltar}>
              {textoVoltar}
            </Button>
          ) : null}
          <Button
            type={aoContinuar ? 'button' : 'submit'}
            form={aoContinuar ? undefined : formulario}
            onClick={aoContinuar}
            disabled={continuarDesligado}
            carregando={continuando}
            className="flex-1"
          >
            {textoContinuar}
          </Button>
        </div>
        {/* A faixa da área segura do aparelho, branca como o rodapé. */}
        <div aria-hidden="true" className="h-[env(safe-area-inset-bottom)]" />
      </div>
    </>
  )
}
