// Trocar o cartão da assinatura ativa no cartão (decisões, seção 20, 09/12/2026). Mesmo padrão de
// `/assinar/renovar`: quem não pode trocar (sem assinatura ativa no cartão, cancelada, renovação
// recusada) volta para a Conta, que mostra a situação certa e a saída que couber.
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { exigirConta } from '@/lib/sessao'
import { adicionalEmVigor, repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { trocaDeCartaoEmAberto } from '@shared/pagamento/abacatepay'
import { TrocarCartao } from './trocar-cartao'

export const metadata: Metadata = { title: 'Trocar cartão' }
export const dynamic = 'force-dynamic'

export default async function TrocarCartaoDaAssinatura() {
  const sessao = await exigirConta()
  const { agora } = dependenciasDaSessao(sessao)
  const d1 = sessao.ambiente.DB
  const aberta = await trocaDeCartaoEmAberto(d1, sessao.contaId, agora)
  if (!aberta.pode) redirect('/conta#assinatura')
  // Os vendedores adicionais têm cartão próprio: a tela avisa que ficam nele.
  const adicionais = await repositorioDeAdicionais(d1, sessao.contaId).listar()
  const outrosNoCartao = adicionais.some((a) => adicionalEmVigor(a) && a.meio === 'cartao')
  return (
    <TrocarCartao
      valorCentavos={aberta.valorDaValidacaoCentavos}
      chavePublica={sessao.ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null}
      pagador={{ nome: sessao.usuario.nome, email: sessao.usuario.email }}
      proximaCobrancaEm={aberta.proximaCobrancaEm}
      outrosNoCartao={outrosNoCartao}
    />
  )
}
