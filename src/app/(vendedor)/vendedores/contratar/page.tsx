// Contratar mais um vendedor (prancha 03; decisões, seção 16). Tela cheia, fora da casca. Com a
// chave de lançamento desligada a página não existe (404), como as rotas de compra.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { lerVendaDeVendedores, lerVendedores } from '@/app/(app)/vendedores/_lib/leitura'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { exigirContaPronta } from '@/lib/sessao'
import { meioLiberadoParaAdicional } from '@shared/assinatura/adicional'
import { repositorioDeAdicionais } from '@shared/db/repos/adicionais/adicionais'
import { repositorioDeCobrancaDosAdicionais } from '@shared/db/repos/adicionais/cobranca'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { TelaDeContratar } from './contratar'

export const metadata: Metadata = { title: 'Contratar mais um vendedor' }

const DIA_DO_MES = new Intl.DateTimeFormat('pt-BR', {
  day: 'numeric',
  timeZone: 'America/Sao_Paulo',
})

export default async function PaginaDeContratar() {
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: '/vendedores/contratar',
  })
  const { contaId, ambiente } = sessao
  const { agora } = dependenciasDaSessao(sessao)
  const venda = await lerVendaDeVendedores(ambiente.DB, contaId, agora)
  if (venda.modo === 'desligado') notFound()

  const cobranca = repositorioDeCobrancaDosAdicionais(ambiente.DB, contaId)
  const [vendedores, assinatura, aberta, vagas, precoCentavos] = await Promise.all([
    lerVendedores(ambiente.DB, contaId, agora),
    repositorioDeAssinaturas(ambiente.DB, contaId).obter(),
    cobranca.compraAberta(agora),
    repositorioDeAdicionais(ambiente.DB, contaId).listar(),
    // O que vai ser cobrado: o preço de hoje, ou o gravado da compra aberta já cobrada.
    cobranca.precoDaProximaCompra(agora),
  ])
  // O final do cartão da assinatura só é conhecido se outro vendedor já pagou com ele (a cópia do
  // token é a mesma, e o provedor devolveu o final na cobrança aprovada).
  const finalDoCartaoSalvo =
    vagas.find(
      (a) =>
        a.meio === 'cartao' &&
        a.finalDoCartao &&
        assinatura?.idNoProvedor &&
        a.idNoProvedor === assinatura.idNoProvedor,
    )?.finalDoCartao ?? null
  const chavePublica = ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null

  return (
    <TelaDeContratar
      bloqueio={venda.motivo}
      vagasLivres={venda.vagasLivres}
      vendedores={vendedores.map((v) => v.nome)}
      temCartaoSalvo={
        assinatura?.meio === 'cartao' &&
        assinatura.provedor === 'abacatepay' &&
        Boolean(assinatura.idNoProvedor)
      }
      finalDoCartaoSalvo={finalDoCartaoSalvo}
      chavePublicaDoCartao={chavePublica}
      pixLiberado={meioLiberadoParaAdicional(venda.modo, 'pix_automatico')}
      pagador={{ nome: sessao.usuario.nome, email: sessao.usuario.email }}
      diaDaCobranca={DIA_DO_MES.format(agora)}
      precoCentavos={precoCentavos}
      // Quem saiu com o Pix esperando o banco volta para a espera, não para a oferta.
      pixEsperando={
        aberta?.meio === 'pix_automatico' && aberta.idNoProvedor
          ? { adicionalId: aberta.id, validoAte: aberta.novaTentativaEm }
          : null
      }
    />
  )
}
