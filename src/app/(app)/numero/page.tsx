// Tela Número: estado da conexão, rampa de envios, pausa e reconexão guiada. Fica aberta para quem
// ainda não assina (é para cá que o onboarding leva), mas conectar exige assinatura: sem ela, a
// tela só orienta e leva a `/assinar`, sem tocar no provedor.
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { dependenciasDaSessao } from '@/app/api/onboarding/_lib/dependencias'
import { caminhoComQuery } from '@/lib/acesso'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { lerPrevia, resumoDaPrevia } from '@/app/api/onboarding/_lib/previa'
import { lerSituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { NumeroSemAssinatura } from './numero-sem-assinatura'
import { vendedorDaTela } from '../vendedores/_lib/leitura'
import { TelaDoNumero } from './tela-do-numero'
import { caminhoDoNumero } from '@/lib/vendedores'
import { vendedorDaConta } from '@/lib/vendedor-atual'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const metadata: Metadata = { title: 'Número' }

export default async function Numero({
  searchParams,
}: {
  searchParams: Promise<{ vendedor?: string | string[] }>
}) {
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/numero', await searchParams)
  const sessao = await exigirContaPronta({ assinatura: 'qualquer', voltar })
  // `/numero?vendedor=<id>` (o "Conectar o número dele" do Início): o número daquele vendedor, na
  // tela dele. O id é conferido contra a conta da sessão; o que não é dela cai no vendedor atual.
  const pedido = (await searchParams).vendedor
  const daUrl = await vendedorDaConta(
    sessao.ambiente.DB,
    sessao.contaId,
    typeof pedido === 'string' ? pedido : null,
  )
  if (daUrl && daUrl.estado !== 'encerrado')
    redirect(caminhoDoNumero({ id: daUrl.id, criando: daUrl.estado === 'criando' }))
  if ((await acessoDaSessao(sessao)) !== 'completo') {
    const perfil = await repositorioDePerfil(
      sessao.ambiente.DB,
      sessao.contaId,
      vendedorPrincipalDa(sessao.contaId),
    ).obter()
    const previa = resumoDaPrevia(lerPrevia(perfil?.respostas), dependenciasDaSessao(sessao).agora)
    return (
      <Pagina largura="estreita">
        <CabecalhoDePagina titulo="Seu número" descricao="Nenhum número conectado" />
        <NumeroSemAssinatura previa={previa} />
      </Pagina>
    )
  }
  // Depois de pagar, a ordem do começo em conversa (#595): o número primeiro, depois onde avisar e
  // os dias e o horário. Sem o contato, conectar segue aqui; com o número conectado, a pessoa volta
  // à conversa do `/comecar` para o contato (a conexão chama `refresh` e cai neste desvio), e a
  // conta não fica no ar sem ele. Quem não está nesse passo (por exemplo, com um aceite novo
  // pendente) segue para cá: a janela padrão vale até lá.
  if (!(await repositorioDeContas(sessao.ambiente.DB, sessao.contaId).contatoConfirmado())) {
    const onboarding = await lerSituacaoDoOnboarding(sessao.ambiente.DB, sessao.contaId)
    if (onboarding.passo === 'contato' && onboarding.numeroConectado) redirect('/comecar')
  }
  // O número é do vendedor atual (o do seletor, conferido contra a conta da sessão).
  const vendedor = await vendedorDaTela(sessao.ambiente.DB, sessao.contaId)
  if (vendedor.estado === 'criando') redirect(`/vendedores/${vendedor.id}/criar`)
  return <TelaDoNumero sessao={sessao} vendedor={vendedor} />
}
