// Tela inicial: quem espera o usuário agora, o que o PJ Closer fez e como está o número.
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import type { DadosDoInicio } from '@/app/api/inicio/dados'
import type { FontesDoInicio } from '@/app/api/inicio/fontes'
import { carregarInicioDoVendedor } from '@/app/api/inicio/por-vendedor'
import { lerSituacaoDoOnboarding } from '@/app/api/onboarding/_lib/situacao'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { vendedorDaPagina } from '@/lib/vendedor-atual'
import { modoDosVendedoresAdicionais } from '@shared/db/repos/adicionais/lancamento'
import { repositorioDeCobrancaDosAdicionais } from '@shared/db/repos/adicionais/cobranca'
import { repositorioDeConversas } from '@shared/db/repos/conversas/conversas'
import { repositorioDeEnsino } from '@shared/db/repos/ensino/ensino'
import type { MedidorDoVendedor } from '@shared/agente/ensino'
import { MedidorDoQueOVendedorSabe } from '../conta/medidor'
import { precoDoAdicional } from '@shared/assinatura/adicional'
import { cookies } from 'next/headers'
import { COOKIE_DA_OFERTA } from './oferta'
import { OfertaDeVendedor } from './oferta-de-vendedor'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { caminhoComQuery } from '@/lib/acesso'
import { exigirContaPronta, type Sessao } from '@/lib/sessao'
import { PainelDoInicio } from './painel'
import { PERIODO_PADRAO } from './regras'

export const metadata: Metadata = { title: 'Início' }

/**
 * Conta nova de verdade: sem número conectado e sem nenhuma empresa abordada até hoje. Só nesse caso
 * o bloco dos números troca os zeros por "Nada ainda". A consulta a mais só roda para quem está sem
 * número e com o período zerado.
 */
async function contaSemHistorico(
  fontes: FontesDoInicio,
  { numero, numeros }: DadosDoInicio,
): Promise<boolean> {
  if (numero.situacao !== 'sem_numero') return false
  if (numeros.abordados + numeros.responderam + numeros.interessados + numeros.fechados > 0) {
    return false
  }
  const desdeSempre = await fontes.conversas.contarMarcos(null)
  return Object.values(desdeSempre).every((quantos) => quantos === 0)
}

/**
 * O vendedor da tela ainda não fez nada (conta com mais de um vendedor): o bloco dos números troca
 * os zeros por "Nada ainda". A consulta a mais só roda com o período zerado.
 */
async function vendedorSemHistorico(
  fontes: FontesDoInicio,
  { numeros }: DadosDoInicio,
): Promise<boolean> {
  if (numeros.abordados + numeros.responderam + numeros.interessados + numeros.fechados > 0) {
    return false
  }
  const desdeSempre = await fontes.conversas.contarMarcos(null)
  return Object.values(desdeSempre).every((quantos) => quantos === 0)
}

/**
 * O cartão "Contratar mais um vendedor" aparece agora? Só com a chave de lançamento ligada, para
 * quem pode comprar (assinatura em dia e vaga livre: some com 3 vendedores), depois da primeira
 * empresa interessada, e se a pessoa não tocou em "Agora não" nos últimos 30 dias (cookie).
 */
async function ofertaDeVendedor(
  ambiente: Sessao['ambiente'],
  contaId: Sessao['contaId'],
): Promise<boolean> {
  try {
    if ((await cookies()).has(COOKIE_DA_OFERTA)) return false
    if ((await modoDosVendedoresAdicionais(ambiente.DB)) === 'desligado') return false
    const cobranca = repositorioDeCobrancaDosAdicionais(ambiente.DB, contaId)
    if ((await cobranca.motivoParaNaoComprar(Date.now())) !== null) return false
    const marcos = await repositorioDeConversas(ambiente.DB, contaId).contarMarcos(null)
    return marcos.interessados > 0
  } catch (erro) {
    // A oferta é um convite: se a leitura falhar, o Início aparece sem ela.
    console.error('Falha ao decidir a oferta de mais um vendedor', erro)
    return false
  }
}

/**
 * O medidor "O que seu vendedor sabe" do vendedor da tela, só enquanto falta algo (tema 5 das
 * melhorias do feedback). É um convite: se a leitura falhar, o Início aparece sem ele.
 */
async function medidorQueFalta(
  ambiente: Sessao['ambiente'],
  contaId: Sessao['contaId'],
  vendedorId: Parameters<typeof repositorioDeEnsino>[2],
): Promise<MedidorDoVendedor | null> {
  try {
    const medidor = await repositorioDeEnsino(ambiente.DB, contaId, vendedorId).medidor()
    return medidor.proximo ? medidor : null
  } catch (erro) {
    console.error('Falha ao ler o que o vendedor sabe', erro)
    return null
  }
}

export default async function Inicio({
  searchParams,
}: {
  searchParams: Promise<{ vendedor?: string | string[] }>
}) {
  // Aberta também para quem ainda não assina: o painel mostra o próximo passo (conectar o número).
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/inicio', await searchParams)
  const { usuario, contaId, ambiente } = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar,
  })
  // Pagou e ainda não disse onde avisar nem os dias e o horário: a conversa do `/comecar` continua
  // (conectar o número e o contato, #595). Sem o contato o motor não envia.
  if (!(await repositorioDeContas(ambiente.DB, contaId).contatoConfirmado())) {
    const onboarding = await lerSituacaoDoOnboarding(ambiente.DB, contaId)
    if (onboarding.passo === 'contato') redirect('/comecar')
  }
  // O vendedor vem da URL ou do cookie e é conferido contra a conta da sessão.
  const vendedor = await vendedorDaPagina(ambiente.DB, contaId, (await searchParams).vendedor)
  const {
    dados: inicial,
    fontes,
    varios,
  } = await carregarInicioDoVendedor(ambiente.DB, contaId, vendedor, PERIODO_PADRAO)
  const semHistorico = varios
    ? await vendedorSemHistorico(fontes, inicial)
    : await contaSemHistorico(fontes, inicial)
  const oferta = await ofertaDeVendedor(ambiente, contaId)
  const medidor = await medidorQueFalta(ambiente, contaId, vendedor.id)
  const primeiroNome = usuario.nome.trim().split(/\s+/)[0]

  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo={primeiroNome ? `Olá, ${primeiroNome}` : 'Início'} />
      <PainelDoInicio
        inicial={inicial}
        semHistorico={semHistorico}
        noFim={
          <>
            {medidor ? (
              <MedidorDoQueOVendedorSabe
                compacto
                medidor={medidor}
                vendedor={{ id: vendedor.id, nome: vendedor.nome }}
                varios={varios}
              />
            ) : null}
            {oferta ? <OfertaDeVendedor precoCentavos={precoDoAdicional()} /> : null}
          </>
        }
      />
    </Pagina>
  )
}
