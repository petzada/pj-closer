'use client'

import type { ComponentProps, FormEventHandler, ReactNode } from 'react'
import { ChevronLeftIcon } from 'lucide-react'
import { useFormContext } from 'react-hook-form'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { useSair } from '@/components/base/hooks/use-sair'
import { useEscritoAntesDaHidratacao, useHidratado } from '@/components/base/formulario'
import { BarraDeProgresso } from '@/components/base/pecas'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

/** Pergunta do onboarding: 28 px / 800 (DESIGN.md, "Fundações"). */
const CLASSES_DA_PERGUNTA = 'text-[1.75rem] leading-[1.15] font-extrabold tracking-[-0.025em]'

/**
 * "Sair", discreto, em todas as telas: quem entrou com a conta errada ou quer continuar depois não
 * fica preso. Link de 44 px, para não competir com a ação da tela.
 */
function Sair() {
  const { sair, saindo } = useSair()
  return (
    <Button
      type="button"
      variant="link"
      onClick={sair}
      carregando={saindo && 'Saindo…'}
      className="text-muted-foreground shrink-0"
    >
      Sair
    </Button>
  )
}

/**
 * A moldura das telas em passos (o novo aceite dos termos e a criação de vendedor; o começo é a
 * conversa de `conversa.tsx`): em cima, o voltar e a barra de progresso; no meio, uma pergunta;
 * embaixo, a ação da tela num rodapé que fica colado no fundo, com a faixa da área segura. Fora da
 * casca, sem navegação.
 *
 * Com `aoEnviar`, a tela inteira é o formulário: o botão do rodapé é `type="submit"`. Até a página
 * hidratar, as ações ficam travadas: sem o JavaScript, o clique (ou o Enter no campo) faria o envio
 * nativo do formulário e recarregaria a página. O campo continua aberto para escrever.
 *
 *   <TelaDoOnboarding progresso={20} aoVoltar={voltar} aoEnviar={enviar} acoes={<BotaoDeEnviar>…}>
 *     <Pergunta>Em qual cidade?</Pergunta>
 *     …
 *   </TelaDoOnboarding>
 */
export function TelaDoOnboarding({
  progresso,
  aoVoltar,
  aoEnviar,
  recado,
  acoes,
  nota,
  semSair = false,
  children,
}: {
  /** De 0 a 100. Ausente: tela fora da sequência (os termos mudaram), sem barra. */
  progresso?: number
  /** Ausente na primeira tela e enquanto o PJ Closer trabalha (a busca não cancela). */
  aoVoltar?: () => void
  aoEnviar?: FormEventHandler<HTMLFormElement>
  /** Erro de salvar: recado em cima do botão; o que foi escrito continua na tela. */
  recado?: ReactNode
  /** Os botões da tela: o principal primeiro. */
  acoes?: ReactNode
  /** Linha pequena embaixo dos botões (o aceite passivo dos termos). */
  nota?: ReactNode
  /** A tela já oferece "Sair da conta" entre as ações. */
  semSair?: boolean
  children: ReactNode
}) {
  const hidratado = useHidratado()
  const miolo = (
    <>
      <header className="mx-auto flex min-h-14 w-full max-w-xl items-center gap-2.5 px-4.5 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        {aoVoltar ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Voltar"
            onClick={aoVoltar}
            className="-ml-3 size-11"
          >
            <ChevronLeftIcon aria-hidden="true" className="size-6" />
          </Button>
        ) : null}
        {progresso === undefined ? (
          <span className="flex-1" />
        ) : (
          <BarraDeProgresso valor={progresso} rotulo="Quanto do começo já foi" className="flex-1" />
        )}
        {semSair ? null : <Sair />}
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4.5 pt-3.5 pb-6">
        {children}
      </main>
      {recado || acoes || nota ? (
        <footer className="bg-card sticky bottom-0 z-30 border-t">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2 px-4.5 py-3">
            {recado}
            {acoes ? (
              <fieldset disabled={!!aoEnviar && !hidratado} className="flex min-w-0 flex-col gap-2">
                {acoes}
              </fieldset>
            ) : null}
            {nota ? <div className="text-muted-foreground text-center text-sm">{nota}</div> : null}
          </div>
          <div aria-hidden="true" className="h-[env(safe-area-inset-bottom)]" />
        </footer>
      ) : null}
    </>
  )
  return aoEnviar ? (
    <form noValidate onSubmit={aoEnviar} className="flex min-h-dvh flex-col">
      {miolo}
    </form>
  ) : (
    <div className="flex min-h-dvh flex-col">{miolo}</div>
  )
}

/** A pergunta da tela, em letra grande. É o título (`h1`) da tela. */
export function Pergunta({ className, ...props }: ComponentProps<'h1'>) {
  return <h1 className={cn(CLASSES_DA_PERGUNTA, className)} {...props} />
}

/** Texto de apoio embaixo da pergunta: 16 px, na cor de apoio. */
export function Apoio({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-muted-foreground', className)} {...props} />
}

/** O recado de erro de salvar, em cima do botão. */
export function RecadoDeFalha({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <AvisoFixo tom="perigo" titulo={titulo}>
      {children}
    </AvisoFixo>
  )
}

/**
 * Uma pergunta com o seu campo, para dentro de um formulário (`<Form>`): a pergunta em letra grande
 * é o rótulo do campo, o apoio vem embaixo dela e o exemplo, embaixo do campo. O erro aparece no
 * próprio campo. `longo` troca a linha única por um campo de várias linhas.
 * O que foi escrito antes da hidratação não se perde (`useEscritoAntesDaHidratacao`).
 */
export function CampoDaPergunta({
  nome,
  pergunta,
  apoio,
  exemplo,
  recado,
  longo = false,
  linhas = 3,
  ...props
}: {
  nome: string
  pergunta: ReactNode
  apoio?: ReactNode
  exemplo?: ReactNode
  /** Recado deste bloco, entre a pergunta e o campo (o texto não foi escrito). */
  recado?: ReactNode
  longo?: boolean
  linhas?: number
} & Pick<
  ComponentProps<'input'>,
  | 'placeholder'
  | 'autoFocus'
  | 'autoComplete'
  | 'autoCapitalize'
  | 'inputMode'
  | 'enterKeyHint'
  | 'type'
>) {
  const { control } = useFormContext()
  const ligar = useEscritoAntesDaHidratacao(nome)
  return (
    <FormField
      control={control}
      name={nome}
      render={({ field }) => (
        <FormItem className="gap-3.5">
          <h1>
            <FormLabel className={cn('block select-text', CLASSES_DA_PERGUNTA)}>
              {pergunta}
            </FormLabel>
          </h1>
          {apoio ? <FormDescription>{apoio}</FormDescription> : null}
          {recado}
          <FormControl comAjuda={!!apoio}>
            {longo ? (
              <Textarea
                rows={linhas}
                placeholder={props.placeholder}
                autoFocus={props.autoFocus}
                {...field}
                ref={ligar(field.ref)}
                value={field.value ?? ''}
              />
            ) : (
              <Input {...props} {...field} ref={ligar(field.ref)} value={field.value ?? ''} />
            )}
          </FormControl>
          <FormMessage />
          {exemplo ? <p className="text-muted-foreground">{exemplo}</p> : null}
        </FormItem>
      )}
    />
  )
}
