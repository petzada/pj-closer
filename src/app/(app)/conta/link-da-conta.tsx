'use client'

import type { ComponentProps } from 'react'
import Link from 'next/link'

/** As seções da Conta que abrem em folha. É também o que vai depois do `#` em `/conta#assinatura`. */
export const SECOES_DA_CONTA = [
  'assinatura',
  'oferta',
  'estilos',
  'avisos',
  'ensino',
  'nao-soube-responder',
  'excluir',
] as const
export type SecaoDaConta = (typeof SECOES_DA_CONTA)[number]

export function ehSecaoDaConta(valor: unknown): valor is SecaoDaConta {
  return (SECOES_DA_CONTA as readonly unknown[]).includes(valor)
}

/** Evento que pede à Conta, já aberta, para abrir a folha de uma seção. */
export const EVENTO_DE_ABRIR_SECAO = 'pj-closer:abrir-secao-da-conta'

/**
 * Link para uma seção da Conta (`/conta#assinatura`). De outra tela, navega e a Conta abre a folha
 * ao chegar. Com a Conta já na tela, a troca do `#` pelo Next não dispara `hashchange`: por isso o
 * clique também avisa a Conta por um evento.
 */
export function LinkDaConta({ href, onClick, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      href={href}
      onClick={(evento) => {
        onClick?.(evento)
        const secao = String(href).split('#')[1]
        if (ehSecaoDaConta(secao)) {
          window.dispatchEvent(new CustomEvent(EVENTO_DE_ABRIR_SECAO, { detail: secao }))
        }
      }}
      {...props}
    />
  )
}
