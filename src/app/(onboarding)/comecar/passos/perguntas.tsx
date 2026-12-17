'use client'

import { type ComponentProps, type ReactNode } from 'react'

import { CampoDeTexto, CampoDeTextoLongo } from '@/components/base/formulario'
import type { PerguntaDaEntrevista } from '@shared/agente/entrevista'

/** Perguntas de resposta curta ganham campo de uma linha, com o teclado certo no celular. */
const CAMPO_CURTO: Partial<
  Record<
    PerguntaDaEntrevista['id'],
    Pick<
      ComponentProps<'input'>,
      'type' | 'inputMode' | 'autoCapitalize' | 'autoCorrect' | 'spellCheck'
    >
  >
> = {
  // Nome de pessoa e de empresa: cada palavra começa com maiúscula.
  apresentacao: { autoCapitalize: 'words' },
  preco: {},
  prazo: {},
  // Link: teclado de endereço, sem maiúscula automática nem corretor.
  portfolio: {
    type: 'url',
    inputMode: 'url',
    autoCapitalize: 'none',
    autoCorrect: 'off',
    spellCheck: false,
  },
}

/**
 * O campo de uma resposta da entrevista (uma linha ou várias, conforme a pergunta), para dentro de
 * um formulário. `nome` é o campo no esquema. Usado pelo onboarding e pela tela de conta.
 */
export function CampoDaResposta({
  pergunta,
  nome,
  rotulo,
  ajuda,
  autoFocus,
}: {
  pergunta: PerguntaDaEntrevista
  nome: string
  rotulo: ReactNode
  ajuda?: ReactNode
  autoFocus?: boolean
}) {
  const curto = CAMPO_CURTO[pergunta.id]
  return curto ? (
    <CampoDeTexto
      nome={nome}
      rotulo={rotulo}
      ajuda={ajuda}
      {...curto}
      autoComplete="off"
      autoFocus={autoFocus}
    />
  ) : (
    <CampoDeTextoLongo nome={nome} rotulo={rotulo} ajuda={ajuda} rows={4} autoFocus={autoFocus} />
  )
}
