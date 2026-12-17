// Página de assinatura: para quem tem conta e ainda não assina (ou quer voltar). Preço, vaga
// guardada e situação vêm do servidor.
//
// Depois do pagamento confirmado, quem ainda não terminou o onboarding ou ainda não escolheu os dias
// e o horário de envio (o passo de contato vem depois do pagamento, 25/11/2026) segue para
// `/comecar`; quem já terminou e ainda não tem número conectado, para `/numero` (a conexão só existe
// para quem pagou); o resto, para `/inicio`.
import type { Metadata } from 'next'
import Link from 'next/link'

import { AvisoFixo } from '@/components/base/aviso-fixo'
import { TITULO_EM_PERGUNTA, TelaCentral } from '@/components/base/tela-central'
import { buttonVariants } from '@/components/ui/button'
import {
  dependenciasDaAssinatura,
  lerAssinatura,
  lerOferta,
} from '@/app/api/assinatura/_lib/tratadores'
import { estadoDoNumeroNaCasca } from '@/app/api/numero/_lib/situacao'
import { lerPrevia, resumoDaPrevia } from '@/app/api/onboarding/_lib/previa'
import { repositorioDeAssinaturas } from '@shared/db/repos/assinaturas/assinaturas'
import { planoAnualLigado } from '@shared/db/repos/assinaturas/plano-anual'
import { planosLigados } from '@shared/db/repos/assinaturas/planos'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { repositorioDePassos } from '@shared/db/repos/passos/passos'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { relatarErro } from '@/lib/erros'
import { exigirConta } from '@/lib/sessao'
import { checkoutLiberado } from '@/app/api/pagamento/checkout/_lib/checkout-da-conta'
import { anuncioDaReceitaNoAr, anuncioDoVendedorNoAr } from './chaves'
import { telaDaFaseANoServidor } from './fase-a/dados'
import { AssinaturaEmDia } from './fase-a/em-dia'
import { TelaDaFaseA } from './fase-a/tela-da-fase-a'
import { planoQueAbreMarcadoNoAssinar } from './vitrine'
import { TelaDeAssinar, type DestinoDepoisDoPagamento, type PlanosNoAssinar } from './assinar'
import { precosDosPlanosDaConta } from './precos-por-conta'
import { vendedorPrincipalDa } from '@shared/contratos/vendedor'

export const metadata: Metadata = { title: 'Assinar' }
export const dynamic = 'force-dynamic'

export default async function Assinar({
  searchParams,
}: {
  searchParams: Promise<{ plano?: string | string[]; pix?: string | string[] }>
}) {
  const sessao = await exigirConta()
  // `?plano=anual`: a tela chega com o Anual marcado. Sem isso, Mensal.
  const pediuOAnual = (await searchParams).plano === 'anual'
  const deps = dependenciasDaAssinatura(sessao)
  let dados
  try {
    dados = await Promise.all([
      lerAssinatura(deps),
      lerOferta(deps),
      estadoDoNumeroNaCasca(sessao.ambiente.DB, sessao.contaId),
      repositorioDePerfil(
        sessao.ambiente.DB,
        sessao.contaId,
        vendedorPrincipalDa(sessao.contaId),
      ).obter(),
      anuncioDaReceitaNoAr(sessao.ambiente.DB),
      anuncioDoVendedorNoAr(sessao.ambiente.DB),
      // Plano anual (seção 17): só com a chave ligada e para quem não tem assinatura em vigor.
      planoAnualLigado(sessao.ambiente.DB),
      repositorioDeAssinaturas(sessao.ambiente.DB, sessao.contaId).podeAssinarOAnual(deps.agora),
      planosLigados(sessao.ambiente.DB),
    ])
  } catch (erro) {
    // A tela de erro do Next aparece igual; o Sentry fica sabendo.
    await relatarErro(erro, { rota: '/assinar' })
    throw erro
  }
  const [
    tela,
    oferta,
    numero,
    perfil,
    receitaLigada,
    vendedoresAdicionais,
    anualLigado,
    podeOAnual,
    vendaDosPlanos,
  ] = dados
  const noOnboarding = sessao.conta.onboardingEtapa !== 'concluido'
  const destinoDepois: DestinoDepoisDoPagamento =
    noOnboarding ||
    !(await repositorioDeContas(sessao.ambiente.DB, sessao.contaId).contatoConfirmado())
      ? '/comecar'
      : numero === null
        ? '/numero'
        : '/inicio'

  // Checkout da fase A liberado (o dev, até o fundador liberar a produção): a tela nova
  // (`design/telas/assinar.html`). Fora dele, a herdada abaixo.
  if (checkoutLiberado(sessao.ambiente)) {
    const faseA = await telaDaFaseANoServidor(sessao.ambiente, sessao.contaId, deps.agora)
    if (faseA.tipo === 'em_dia') {
      return <AssinaturaEmDia proximaCobrancaEm={faseA.proximaCobrancaEm} destino={destinoDepois} />
    }
    return (
      <TelaDaFaseA
        marcado={faseA.marcado}
        empresa={faseA.empresa}
        email={sessao.usuario.email}
        chavePublicaDoCartao={sessao.ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null}
        destinoDepois={destinoDepois}
      />
    )
  }

  if (tela.situacao === 'isenta' || tela.situacao === 'ativa' || tela.situacao === 'em_tentativa') {
    const configurar = destinoDepois === '/comecar'
    const comProblema = tela.situacao === 'em_tentativa' || tela.cancelada
    return (
      <TelaCentral
        className="justify-start gap-4"
        pe={
          configurar ? (
            <Link href="/comecar" className={buttonVariants({ className: 'w-full' })}>
              Continuar a configuração
            </Link>
          ) : (
            <>
              <Link href="/inicio" className={buttonVariants({ className: 'w-full' })}>
                Ir para o PJ Closer
              </Link>
              <Link
                href="/conta#assinatura"
                className={buttonVariants({ variant: 'secondary', className: 'w-full' })}
              >
                Ver minha assinatura
              </Link>
            </>
          )
        }
      >
        <h1 className={TITULO_EM_PERGUNTA}>
          {tela.situacao === 'isenta' ? 'Esta conta é isenta' : 'Você já assina o PJ Closer'}
        </h1>
        {comProblema ? (
          <AvisoFixo tom="atencao">{tela.explicacao}</AvisoFixo>
        ) : (
          <p className="text-muted-foreground">{tela.explicacao}</p>
        )}
        {/* Quem já é anual não precisa ouvir que o anual "é para quem ainda não assina". */}
        {pediuOAnual && anualLigado && tela.situacao !== 'isenta' && tela.ciclo !== 'anual' ? (
          <p className="text-muted-foreground">O plano anual é para quem ainda não assina.</p>
        ) : null}
      </TelaCentral>
    )
  }

  // A garantia de 7 dias vale só na primeira assinatura: quem já pagou alguma vez não tem (contado
  // no servidor, sobre todos os pagamentos).
  const primeiraAssinatura = !oferta.jaPagou

  // Medição: o servidor entregou a página de pagar. Comparada com `visitou` (marcada pelo navegador
  // depois de carregar), mostra quem recebeu a página e não conseguiu usá-la. Nunca derruba a página.
  try {
    await repositorioDePassos(sessao.ambiente.DB, sessao.contaId).marcar(
      'pagina_servida',
      deps.agora,
    )
  } catch (erro) {
    await relatarErro(erro, { rota: '/assinar' })
  }

  // Planos Essencial e Completo (seção 20): só com a chave `configuracoes.planos` ligada. Desligada,
  // a tela não recebe nada e fica como sempre (mesmo para quem tem o Completo gravado: a leitura da
  // assinatura traz `planos` para ele, mas a venda do Completo continua fechada).
  let planos: PlanosNoAssinar | null = null
  if (vendaDosPlanos && tela.planos && oferta.precosPorPlano) {
    const voltando =
      tela.situacao === 'vencida_leitura' ||
      (tela.situacao === 'encerrada' && Boolean(oferta.jaPagou))
    planos = {
      // Quem volta vê marcado o plano que tinha; com a oferta de recuperação valendo, o Essencial
      // (onde está o desconto).
      inicial: planoQueAbreMarcadoNoAssinar({
        planoDeQuemVolta: voltando ? tela.planos.plano : null,
        comRecuperacao: Boolean(oferta.precosPorPlano.inicial.mensal.desconto),
      }),
      // Os preços que a reserva vai cobrar, por plano e ciclo, vindos do servidor.
      precos: precosDosPlanosDaConta(oferta.precosPorPlano),
    }
  }

  return (
    <TelaDeAssinar
      oferta={oferta}
      planos={planos}
      situacao={tela.situacao}
      email={sessao.usuario.email}
      nome={sessao.usuario.nome}
      reservaAte={tela.reservaAte}
      chavePublicaDoCartao={sessao.ambiente.ABACATEPAY_PUBLIC_KEY?.trim() || null}
      destinoDepois={destinoDepois}
      primeiraAssinatura={primeiraAssinatura}
      previa={resumoDaPrevia(lerPrevia(perfil?.respostas), deps.agora)}
      receitaLigada={receitaLigada}
      vendedoresAdicionais={vendedoresAdicionais}
      anualDisponivel={anualLigado && podeOAnual}
      cicloInicial={pediuOAnual && anualLigado && podeOAnual ? 'anual' : 'mensal'}
      // O paywall da área logada: quem ainda não quer assinar volta ao painel.
      voltarPara={noOnboarding ? null : '/inicio'}
    />
  )
}
