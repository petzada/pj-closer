'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import type { SituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { ConversaDoComeco } from './conversa'
import { EsqueletoDoOnboarding } from './esqueleto'

/** Versões de `/comecar` já mostradas nesta aba (só no navegador: é preenchido num efeito). */
const VERSOES_MOSTRADAS = new Set<string>()

/**
 * O começo (redesign de 12/2026): uma conversa só com a assistente (`conversa.tsx`), que abre no ponto
 * em que a pessoa parou (calculado a partir do que o servidor já gravou). Depois do pagamento,
 * quem ainda não escolheu os dias e o horário volta aqui para a mesma conversa: conecta o número
 * e, com ele conectado, diz onde avisar e os dias e o horário.
 *
 * `versao` muda a cada desenho da página no servidor. O voltar do navegador (de `/assinar`, por
 * exemplo) reaproveita a página guardada pelo roteador, com a `inicial` de quando ela foi aberta: o
 * passo e os dados daquela hora. Uma versão que esta aba já mostrou é sinal disso: o fluxo pede a
 * página de novo ao servidor e só aparece com o passo atual.
 */
export function Fluxo({ inicial, versao }: { inicial: SituacaoDoOnboarding; versao?: string }) {
  const router = useRouter()
  const [desatualizado] = useState(() => versao !== undefined && VERSOES_MOSTRADAS.has(versao))
  // Tudo feito (o contato já foi informado): o próximo passo é a tela do número.
  const conexao = inicial.concluido && inicial.passo === 'conexao'
  useEffect(() => {
    if (versao === undefined) return
    if (desatualizado) router.refresh()
    else VERSOES_MOSTRADAS.add(versao)
  }, [versao, desatualizado, router])

  useEffect(() => {
    if (conexao) router.replace('/numero')
  }, [conexao, router])

  if (desatualizado || conexao) {
    return <EsqueletoDoOnboarding texto="Carregando de onde você parou…" />
  }
  return <ConversaDoComeco inicial={inicial} />
}
