// O começo em conversa com a assistente (#595): do primeiro login à campanha montada. Com a mensagem
// pronta, "Ver minha campanha" leva a Campanhas (de lá, "Iniciar campanha" → `/numero` → `/assinar`,
// sem tocar no provedor); quem paga volta aqui, na mesma conversa, para o que
// faltou, mesmo com o onboarding já concluído: conectar o número (em `/numero`, que devolve a pessoa
// para cá) e, com ele conectado, onde avisar e os dias e o horário.
//
// Fase A (E2.1, `design/telas/onboarding.html`, quadros 01 a 03): antes da conversa, o CNPJ, o site
// e o perfil gerado pela IA (`./leitura`). A conversa herdada segue depois do "Está certo" até as
// outras issues do E2 trocarem os quadros 04 a 07. A conta que concluiu o onboarding sem CNPJ vê só
// o quadro 01 e volta para onde ia (RF1).
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { lerSituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { exigirConta, ROTA_INICIAL } from '@/lib/sessao'
import { formatarCnpj } from '@shared/conta/cnpj'
import { repositorioDoPerfilProposto } from '@shared/onboarding/perfil-proposto'
import { quadroDaLeitura } from '@shared/onboarding/quadro'
import { Fluxo } from './fluxo'
import { LeituraDoSite } from './leitura/leitura'
import { NovoAceiteDosTermos } from './passos/termos'

export const metadata: Metadata = { title: 'Vamos começar' }

export default async function Comecar({
  searchParams,
}: {
  searchParams?: Promise<{ voltar?: string | string[] }>
}) {
  const { contaId, ambiente, usuario, conta } = await exigirConta()
  const [lida, perfil] = await Promise.all([
    lerSituacaoDoOnboarding(ambiente.DB, contaId),
    repositorioDoPerfilProposto(ambiente.DB, contaId).obter(),
  ])
  const situacao = { ...lida, emailDoLogin: usuario.email }
  const quadro = quadroDaLeitura({
    etapa: conta.onboardingEtapa,
    papel: conta.papel,
    cnpj: conta.cnpj,
    propostaGravada: perfil.proposta !== null,
  })
  const { voltar: voltarBruto } = (await searchParams) ?? {}
  const voltar = typeof voltarBruto === 'string' ? voltarBruto : null
  const leitura = (concluido: boolean) =>
    quadro ? (
      <LeituraDoSite
        quadro={quadro}
        cnpj={conta.cnpj ? formatarCnpj(conta.cnpj) : null}
        perfil={{ site: perfil.site, proposta: perfil.proposta }}
        concluido={concluido}
        voltar={voltar}
      />
    ) : null

  if (situacao.concluido) {
    // Os termos ou a política mudaram de versão: quem já usa aceita de novo antes de voltar.
    // `voltar`: o caminho que a pessoa abriu antes do aceite (a tela confere se é deste site).
    if (!situacao.aceitouOsTermos) return <NovoAceiteDosTermos voltar={voltar} />
    // Concluiu sem CNPJ (RF1): só o quadro 01, e volta para onde ia.
    if (quadro === 'cnpj') return leitura(true)
    // Pagou depois de concluir e ainda não escolheu os dias e o horário: número e contato aqui.
    if (situacao.passo !== 'contato') redirect(ROTA_INICIAL)
  }

  // Fase A: CNPJ, site e perfil gerado antes da conversa.
  if (!situacao.concluido && quadro) return leitura(false)

  // Uma versão por desenho: o fluxo reconhece a página velha que o voltar do navegador restaura.
  const versao = crypto.randomUUID()
  return <Fluxo key={versao} inicial={situacao} versao={versao} />
}
