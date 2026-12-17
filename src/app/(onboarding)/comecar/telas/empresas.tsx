'use client'

import type { ReactNode } from 'react'

import { Bloco } from '@/components/entrada/blocos'
import { VERSAO_DA_POLITICA, VERSAO_DOS_TERMOS } from '@/content/legal/versoes'
import { pedir } from '@/app/(app)/numero/pedir'
import { noPlural } from '../roteiro'

/*
 * As empresas da busca grátis na conversa: o bloco de ouro "Achei 38" (quadro 04) e o aceite dos
 * Termos e da Política, logo depois dele, antes de "O que você vende para elas?".
 */

/**
 * "Achei 38 barbearias em Campinas". O número é o de empresas para abordar que a busca achou (sem
 * site próprio, com telefone e livres); a campanha leva as primeiras delas. O WhatsApp de cada uma
 * só é conferido depois, com o número conectado: a legenda diz "com telefone".
 */
export function BlocoDoAchado({
  quantas,
  nicho,
  cidade,
}: {
  quantas: number
  nicho: string
  cidade: string
}) {
  return (
    <Bloco
      tom="ouro"
      titulo="Achei"
      numero={quantas}
      legenda={`${noPlural(nicho)} em ${cidade}, todas com telefone`}
      pose="comemorando"
    />
  )
}

/**
 * Registra o aceite dos Termos de uso e da Política de privacidade (o "Aceito" da conversa), com a
 * versão de cada um.
 */
export async function aceitarOsTermos(): Promise<void> {
  await pedir('/api/onboarding/termos', 'POST', {
    aceito: true,
    versaoDosTermos: VERSAO_DOS_TERMOS,
    versaoDaPolitica: VERSAO_DA_POLITICA,
  })
}

/** Link de texto legal dentro de um balão escuro da assistente: abre em outra aba. */
export function LinkNoBalao({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium underline underline-offset-4 outline-offset-2 focus-visible:outline-3 focus-visible:outline-(--entrada-ouro)"
    >
      {children}
    </a>
  )
}
