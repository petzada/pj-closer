// "Testar meu vendedor" (melhorias do feedback, tema 3, item 4): o usuário conversa com o próprio
// vendedor no papel de uma empresa. O id vem da URL e só vale depois de conferido contra a conta
// da sessão (decisões, seção 16); só vendedor em vigor, como nas rotas. A página abre para quem
// não tem assinatura ativa (mostra a saída); quem barra o teste em si são as rotas de
// `api/teste-do-vendedor`.
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { Pagina } from '@/components/base/pagina'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import { TETO_DO_TESTE_DO_VENDEDOR_POR_DIA } from '@shared/contratos/uso'
import { vendedoresDaConta } from '@shared/db/repos/adicionais/vigor'
import { repositorioDeCampanhas } from '@shared/db/repos/campanhas/campanhas'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { repositorioDeUsoPorDia } from '@shared/db/repos/uso-por-dia/uso-por-dia'
import { TesteDoVendedor } from './teste'

export const metadata: Metadata = { title: 'Testar meu vendedor' }

export default async function Testar({ params }: { params: Promise<{ vendedorId: string }> }) {
  const { vendedorId } = await params
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: `/vendedores/${encodeURIComponent(vendedorId)}/testar`,
  })
  const { contaId, ambiente } = sessao
  const vendedor = await vendedorDaConta(ambiente.DB, contaId, vendedorId)
  if (!vendedor || vendedor.estado === 'encerrado') notFound()
  if (vendedor.estado === 'criando') redirect(`/vendedores/${vendedor.id}/criar`)
  // Adicional com a vaga vencida: as rotas do teste recusam, então a página também.
  const emVigor = (await vendedoresDaConta(ambiente.DB, contaId)).some(
    (v) => v.id === vendedor.id && v.emVigor,
  )
  if (!emVigor) notFound()

  const { agora } = dependenciasDaSessao(sessao)
  const [perfil, restantesHoje, campanhas, acesso] = await Promise.all([
    repositorioDePerfil(ambiente.DB, contaId, vendedor.id).paraOAgente(),
    repositorioDeUsoPorDia(ambiente.DB, contaId).restantes('teste_do_vendedor', agora),
    repositorioDeCampanhas(ambiente.DB, contaId).listar({ vendedorId: vendedor.id }),
    acessoDaSessao(sessao),
  ])

  return (
    <Pagina largura="estreita">
      <TesteDoVendedor
        vendedor={{ id: vendedor.id, nome: vendedor.nome }}
        campanhas={campanhas.map(({ id, nome }) => ({ id, nome }))}
        perfilPronto={perfil !== null}
        semAssinatura={acesso !== 'completo'}
        restantesHoje={restantesHoje}
        tetoPorDia={TETO_DO_TESTE_DO_VENDEDOR_POR_DIA}
      />
    </Pagina>
  )
}
