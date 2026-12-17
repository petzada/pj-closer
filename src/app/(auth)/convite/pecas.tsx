// Peças das telas do convidado (`design/telas/equipe.html`, quadros 04 a 12): a tela avulsa com a
// marca e um rótulo à direita (o nome da empresa ou o passo, "1 de 2"), o selo do papel e o título.
import type { ReactNode } from 'react'

import { Logo } from '@/components/base/logo'
import { TITULO_EM_PERGUNTA, TelaCentral } from '@/components/base/tela-central'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { PapelNaConta } from '@shared/contratos/usuarios-da-conta'

export const NOME_DO_PAPEL: Record<PapelNaConta, string> = {
  gestor: 'gestor',
  responsavel: 'responsável',
}

export function TelaDoConvite({
  rotulo,
  pe,
  children,
}: {
  /** À direita da marca: a empresa ou o passo ("1 de 2"). */
  rotulo?: ReactNode
  pe?: ReactNode
  children: ReactNode
}) {
  return (
    <TelaCentral
      semLink
      topo={
        <div className="flex w-full items-center justify-between gap-3">
          <Logo className="text-xl" />
          {rotulo ? (
            <span className="text-muted-foreground truncate text-base">{rotulo}</span>
          ) : null}
        </div>
      }
      pe={pe}
      className="justify-start"
    >
      <div className="grid gap-5">{children}</div>
    </TelaCentral>
  )
}

export function TituloDoConvite({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return <h1 className={cn(TITULO_EM_PERGUNTA, className)}>{children}</h1>
}

export function SeloDoPapel({ papel }: { papel: PapelNaConta }) {
  return (
    <div>
      <Badge>{NOME_DO_PAPEL[papel]}</Badge>
    </div>
  )
}

/** Duas letras para o avatar: do nome, ou do e-mail quando não há nome. */
export function iniciais(texto: string): string {
  const partes = texto
    .trim()
    .split(/[\s@._-]+/)
    .filter(Boolean)
  const letras =
    partes.length > 1 && !texto.includes('@')
      ? (partes[0][0] ?? '') + (partes.at(-1)?.[0] ?? '')
      : texto.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2)
  return letras.toLocaleUpperCase('pt-BR') || '?'
}

export function Avatar({ texto }: { texto: string }) {
  return (
    <span
      aria-hidden="true"
      className="bg-pedra grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold"
    >
      {iniciais(texto)}
    </span>
  )
}
