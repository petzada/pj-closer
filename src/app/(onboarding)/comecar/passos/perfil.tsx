'use client'

import { z } from 'zod'

import { CampoDeTextoLongo } from '@/components/base/formulario'
import {
  TAMANHO_MAXIMO_DO_PERFIL,
  TAMANHO_MINIMO_DO_PERFIL,
} from '@/app/api/onboarding/_lib/limites'

/** Validação do texto do perfil na tela (a rota confere de novo). Onboarding e conta usam a mesma. */
export const esquemaDoTextoDoPerfil = z
  .string()
  .trim()
  .min(TAMANHO_MINIMO_DO_PERFIL, 'O texto está curto demais. Conte um pouco mais do que você faz.')
  .max(
    TAMANHO_MAXIMO_DO_PERFIL,
    `O texto está longo demais. Resuma em até ${TAMANHO_MAXIMO_DO_PERFIL} caracteres.`,
  )

/** O campo do texto do perfil, para dentro de um formulário que tenha o campo `texto`. */
export function CampoDoTextoDoPerfil() {
  return (
    <CampoDeTextoLongo
      nome="texto"
      rotulo="Seu perfil de oferta"
      ajuda="Pode mudar o que quiser. Sem promessas de resultado e sem links."
      rows={12}
      className="[&_textarea]:min-h-64"
    />
  )
}
