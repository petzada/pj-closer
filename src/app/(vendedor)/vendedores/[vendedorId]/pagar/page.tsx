// Pagar um vendedor adicional que não está em dia (prancha 07; decisões, seção 16): o vencido (até
// o dia 7 depois do vencimento, que volta com a mesma oferta, campanhas e conversas) ou a cobrança
// recusada no cartão ("tentar de novo agora", no cartão do vendedor ou em outro). Tela cheia, fora
// da casca, como a de contratar.
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { cobrancaNaTela, lerVendaDeVendedores } from '@/app/(app)/vendedores/_lib/leitura'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { exigirContaPronta } from '@/lib/sessao'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import {
  meioLiberadoParaAdicional,
  pagamentoPossivelDoAdicional,
} from '@shared/assinatura/adicional'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import {
  dadosDoAdicional,
  repositorioDeCobrancaDosAdicionais,
} from '@shared/db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { TelaDePagar } from './pagar'

export const metadata: Metadata = { title: 'Pagar o vendedor' }

export default async function PaginaDePagarOVendedor({
  params,
}: {
  params: Promise<{ vendedorId: string }>
}) {
  const { vendedorId } = await params
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: `/vendedores/${encodeURIComponent(vendedorId)}/pagar`,
  })
  const { contaId, ambiente } = sessao
  // O id vem da URL: só vale depois de conferido contra a conta da sessão.
  const vendedor = await vendedorDaConta(ambiente.DB, contaId, vendedorId)
  if (!vendedor) notFound()
  if (vendedor.papel !== 'adicional' || vendedor.estado === 'encerrado') {
    redirect(`/vendedores/${vendedor.id}`)
  }
  const { agora } = dependenciasDaSessao(sessao)
  const adicional = await repositorioDeAdicionais(ambiente.DB, contaId).doVendedor(vendedor.id)
  const possivel = adicional
    ? pagamentoPossivelDoAdicional(dadosDoAdicional(adicional), agora)
    : null
  if (!adicional || !possivel) redirect(`/vendedores/${vendedor.id}`)

  const cobranca = repositorioDeCobrancaDosAdicionais(ambiente.DB, contaId)
  const [venda, assinatura, motivo] = await Promise.all([
    lerVendaDeVendedores(ambiente.DB, contaId, agora),
    repositorioDeAssinaturas(ambiente.DB, contaId).obter(),
    cobranca.motivoParaReativar(adicional, agora),
  ])
  const naTela = cobrancaNaTela(adicional, agora)
  const cartaoDoVendedor =
    adicional.meio === 'cartao' &&
    Boolean(adicional.idNoProvedor && adicional.idDoClienteNoProvedor)
  const cartaoDaAssinatura =
    assinatura?.meio === 'cartao' &&
    assinatura.provedor === 'abacatepay' &&
    Boolean(assinatura.idNoProvedor && assinatura.idDoClienteNoProvedor)

  return (
    <TelaDePagar
      vendedor={{ id: vendedor.id, nome: vendedor.nome }}
      adicionalId={adicional.id}
      precoCentavos={adicional.precoCentavos}
      caso={possivel}
      bloqueio={motivo === 'vendedor_encerrado' ? null : motivo}
      leituraAte={naTela.leituraAte}
      reativarAte={naTela.reativarAte}
      novaTentativaEm={naTela.novaTentativaEm}
      cartaoSalvo={
        cartaoDoVendedor
          ? { de: 'vendedor', final: adicional.finalDoCartao }
          : cartaoDaAssinatura
            ? { de: 'assinatura', final: null }
            : null
      }
      chavePublicaDoCartao={ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null}
      // O Pix só paga o vencido (a cobrança recusada no Pix segue a tolerância da Woovi).
      pixLiberado={
        possivel === 'reativar' && meioLiberadoParaAdicional(venda.modo, 'pix_automatico')
      }
      pagador={{ nome: sessao.usuario.nome, email: sessao.usuario.email }}
    />
  )
}
