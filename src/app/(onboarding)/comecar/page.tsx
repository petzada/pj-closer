// O começo em conversa com a assistente (#595): do primeiro login à campanha montada. Com a mensagem
// pronta, "Ver minha campanha" leva a Campanhas (de lá, "Iniciar campanha" → `/numero` → `/assinar`,
// sem tocar no provedor); quem paga volta aqui, na mesma conversa, para o que
// faltou, mesmo com o onboarding já concluído: conectar o número (em `/numero`, que devolve a pessoa
// para cá) e, com ele conectado, onde avisar e os dias e o horário.
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { lerSituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { exigirConta, ROTA_INICIAL } from '@/lib/sessao'
import { Fluxo } from './fluxo'
import { NovoAceiteDosTermos } from './passos/termos'

export const metadata: Metadata = { title: 'Vamos começar' }

export default async function Comecar({
  searchParams,
}: {
  searchParams?: Promise<{ voltar?: string | string[] }>
}) {
  const { contaId, ambiente, usuario } = await exigirConta()
  const situacao = {
    ...(await lerSituacaoDoOnboarding(ambiente.DB, contaId)),
    emailDoLogin: usuario.email,
  }
  if (situacao.concluido) {
    // Os termos ou a política mudaram de versão: quem já usa aceita de novo antes de voltar.
    // `voltar`: o caminho que a pessoa abriu antes do aceite (a tela confere se é deste site).
    if (!situacao.aceitouOsTermos) {
      const { voltar } = (await searchParams) ?? {}
      return <NovoAceiteDosTermos voltar={typeof voltar === 'string' ? voltar : null} />
    }
    // Pagou depois de concluir e ainda não escolheu os dias e o horário: número e contato aqui.
    if (situacao.passo !== 'contato') redirect(ROTA_INICIAL)
  }

  // Uma versão por desenho: o fluxo reconhece a página velha que o voltar do navegador restaura.
  const versao = crypto.randomUUID()
  return <Fluxo key={versao} inicial={situacao} versao={versao} />
}
