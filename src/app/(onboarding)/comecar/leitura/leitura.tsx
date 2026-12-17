'use client'

// Os três primeiros quadros do onboarding da fase A (E2.1, RF4): CNPJ, site e perfil gerado. Abre
// no quadro que a página calculou (`quadroDaLeitura`) e avança sem recarregar; "Está certo" pede a
// página de novo ao servidor, que segue para o resto do onboarding.
//
// `concluido`: a conta que já concluiu o onboarding sem CNPJ (RF1) vê só o quadro 01 e, gravado o
// CNPJ, volta para onde ia (`voltar`, conferido como no novo aceite dos termos) ou para o Início.
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import type { PerfilNaTela } from '@/app/api/onboarding/_lib/perfil-do-site'
import type { QuadroDaLeitura } from '@shared/onboarding/quadro'
import { destinoDepoisDoAceite } from '../passos/termos'
import { QuadroDoCnpj } from './quadro-cnpj'
import { QuadroDoPerfil } from './quadro-perfil'
import { QuadroDoSite } from './quadro-site'

export function LeituraDoSite({
  quadro: inicial,
  cnpj,
  perfil: perfilInicial,
  concluido = false,
  voltar = null,
}: {
  quadro: QuadroDaLeitura
  /** O CNPJ já gravado, formatado. */
  cnpj: string | null
  perfil: PerfilNaTela
  concluido?: boolean
  voltar?: string | null
}) {
  const router = useRouter()
  const [quadro, setQuadro] = useState<QuadroDaLeitura>(inicial)
  const [perfil, setPerfil] = useState<PerfilNaTela>(perfilInicial)

  if (quadro === 'cnpj') {
    return (
      <QuadroDoCnpj
        inicial={cnpj}
        aoConcluir={() => {
          if (concluido) router.replace(destinoDepoisDoAceite(voltar))
          else setQuadro(perfil.proposta ? 'perfil' : 'site')
        }}
      />
    )
  }
  if (quadro === 'site' || !perfil.proposta) {
    return (
      <QuadroDoSite
        inicial={perfil.site}
        aoMontar={(novo) => {
          setPerfil(novo)
          setQuadro('perfil')
        }}
      />
    )
  }
  return <QuadroDoPerfil inicial={perfil.proposta} aoConfirmar={() => router.refresh()} />
}
