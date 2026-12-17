// Pagar a renovação recusada com outro cartão (#547; mockup em
// docs/telas/renovacao/01-pagar-agora.html). Só para quem está em nova tentativa no cartão: os
// demais voltam para a Conta, que mostra a situação certa.
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { exigirConta } from '@/lib/sessao'
import { somarUmAno } from '@shared/assinatura/anual'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { renovacaoEmAberto } from '@shared/pagamento/abacatepay'
import { RenovarComOutroCartao } from './renovar'

export const metadata: Metadata = { title: 'Usar outro cartão' }
export const dynamic = 'force-dynamic'

export default async function Renovar() {
  const sessao = await exigirConta()
  const { agora } = dependenciasDaSessao(sessao)
  const aberta = await renovacaoEmAberto(sessao.ambiente.DB, sessao.contaId, agora)
  if (aberta.resultado !== 'pode') redirect('/conta#assinatura')
  const assinatura = await repositorioDeAssinaturas(sessao.ambiente.DB, sessao.contaId).obter()
  return (
    <RenovarComOutroCartao
      valorCentavos={aberta.valorCentavos}
      chavePublica={sessao.ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null}
      pagador={{ nome: sessao.usuario.nome, email: sessao.usuario.email }}
      novaTentativaEm={aberta.novaTentativaEm}
      // No anual, o ano novo emenda no que acabou.
      anualValeAte={
        aberta.ciclo === 'anual' && assinatura?.periodoAte
          ? somarUmAno(assinatura.periodoAte)
          : null
      }
    />
  )
}
