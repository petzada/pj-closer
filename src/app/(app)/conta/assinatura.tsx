'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatarReais } from '@shared/agente/regras'
import { PRECO_ANUAL_CENTAVOS, ehParcelasDoAnual } from '@shared/assinatura/anual'
import type { UltimaTrocaDeCartao } from '@shared/pagamento/abacatepay'
import type { JanelaDeCancelamento } from '@/app/api/assinatura/_lib/permanencia'
import {
  NOME_DO_MEIO,
  formatarData,
  formatarDia,
  textoDasParcelas,
  ultimoPagamentoPago,
  type AssinaturaNaTela,
  type PagamentoNaTela,
} from '@/app/api/assinatura/_lib/visao'
import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import {
  aceitarOfertaDePermanencia,
  cancelarAssinatura,
  pausarCampanhas,
  type MotivoDoCancelamento,
} from '@/app/assinar/pagamento'
import { Dado } from './folha'
import { JanelaDoCancelamento, type RespostaDaJanela } from './janela-de-cancelamento'
import { PagarRenovacao } from './pagar-renovacao'
import {
  ConviteParaSubir,
  DescidaMarcadaNaFolha,
  MudarParaOEssencial,
  ROTAS_DO_PLANO,
  SubirParaOCompleto,
  nomeDoPlano,
  type RotasDoPlano,
} from './plano'

/** A tela da troca de cartão (`src/app/assinar/cartao`), que volta com `?cartao=trocado`. */
export const TELA_DA_TROCA_DE_CARTAO = '/assinar/cartao'

/** A última troca de cartão das últimas 24 horas (`GET /api/pagamento/cartao/troca`). */
export type UltimaTrocaNaTela = UltimaTrocaDeCartao | null

async function lerUltimaTrocaDoServidor(): Promise<UltimaTrocaNaTela> {
  const { ultima } = await pedir<{ ultima: UltimaTrocaNaTela }>('/api/pagamento/cartao/troca')
  return ultima
}

/**
 * Recado da última troca de cartão: em confirmação ou não concluída. A troca que valeu não ganha
 * recado (o aviso "Cartão trocado." sai na volta da tela da troca). Nunca promete devolver uma
 * cobrança que pode não ter saído.
 */
function RecadoDaTroca({ ultima }: { ultima: UltimaTrocaNaTela }) {
  if (!ultima || ultima.situacao === 'trocado') return null
  const devolucao = ultima.cobrancaPodeTerSaido
    ? ' Se a cobrança de R$ 1,00 tiver saído, ela é devolvida.'
    : ''
  if (ultima.situacao === 'em_confirmacao') {
    return (
      <AvisoFixo titulo="Troca de cartão em confirmação">
        O cartão anterior continua valendo até a confirmação.{devolucao}
      </AvisoFixo>
    )
  }
  return (
    <AvisoFixo tom="atencao" titulo="A troca de cartão não foi concluída.">
      O cartão anterior continua valendo.{devolucao}
    </AvisoFixo>
  )
}

/**
 * "Trocar cartão" (seção 20): só com a assinatura ativa no cartão e sem cancelamento. Com a
 * renovação recusada (`em_tentativa`) a saída é o "pagar com outro cartão" (`PagarRenovacao`).
 * O servidor confere de novo (`trocaDeCartaoEmAberto`).
 */
export function podeTrocarOCartao(tela: AssinaturaNaTela): boolean {
  return tela.situacao === 'ativa' && tela.meio === 'cartao' && !tela.cancelada
}

/** O teste dado pelo fundador ainda vale e não há assinatura paga em curso. */
export function emTeste(tela: AssinaturaNaTela): boolean {
  return Boolean(tela.trialAte) && tela.situacao !== 'ativa' && tela.situacao !== 'em_tentativa'
}

/**
 * A situação em uma ou duas palavras, para caber à direita da linha "Assinatura". No anual em
 * vigor, o ciclo e a data que importa (renovação, fim do ano pago) ou a cobrança que não passou.
 */
export function situacaoCurta(tela: AssinaturaNaTela): string {
  if (emTeste(tela)) return 'Em teste'
  if (tela.ciclo === 'anual') {
    if (tela.situacao === 'em_tentativa') return 'Anual · pagamento não passou'
    if (tela.situacao === 'ativa' && tela.cancelada && tela.acessoAte) {
      return `Anual · até ${formatarData(tela.acessoAte)}`
    }
    if (tela.situacao === 'ativa' && !tela.cancelada && tela.proximoVencimentoEm) {
      return `Anual · renova em ${formatarData(tela.proximoVencimentoEm)}`
    }
  }
  if (tela.cancelada && tela.situacao === 'ativa') return 'Cancelada'
  switch (tela.situacao) {
    case 'isenta':
      return 'Isenta'
    case 'sem_assinatura':
      return 'Inativa'
    case 'aguardando_pagamento':
      return 'A pagar'
    case 'ativa':
      return 'Ativa'
    case 'em_tentativa':
      return 'Em atraso'
    case 'vencida_leitura':
      return 'Vencida'
    case 'encerrada':
      return 'Encerrada'
  }
}

/**
 * O miolo da folha "Assinatura": situação em linguagem simples, preço, vencimento, forma de
 * pagamento, histórico e cancelamento. A conta isenta só vê o recado de isenção.
 */
export function Assinatura({
  inicial,
  historico,
  janela = null,
  adicionaisEmVigor = 0,
  aoMudar,
  aoRevisarOferta,
  cancelar = cancelarAssinatura,
  aceitarOferta = aceitarOfertaDePermanencia,
  pausar = pausarCampanhas,
  rotasDoPlano = ROTAS_DO_PLANO,
  lerUltimaTroca = lerUltimaTrocaDoServidor,
}: {
  inicial: AssinaturaNaTela
  historico: PagamentoNaTela[]
  /** Números da conta e oferta de permanência para a janela de cancelamento (lidos no servidor). */
  janela?: JanelaDeCancelamento | null
  /** Vendedores adicionais em vigor: o cancelamento do anual avisa que eles param junto. */
  adicionaisEmVigor?: number
  /** A assinatura mudou (cancelou, aceitou o desconto): a linha da Conta mostra a situação nova. */
  aoMudar?: (tela: AssinaturaNaTela) => void
  /** "Revisar minha oferta", na janela de cancelamento: abre a folha "Sua oferta". */
  aoRevisarOferta?: () => void
  /** Só os testes passam outras; o padrão chama as rotas do servidor. */
  cancelar?: (
    meio: AssinaturaNaTela['meio'],
    resposta?: MotivoDoCancelamento,
  ) => Promise<AssinaturaNaTela>
  aceitarOferta?: (comentario?: string) => Promise<AssinaturaNaTela>
  pausar?: (campanhas: string[]) => Promise<void>
  /** Subir para o Completo e voltar para o Essencial (seção 20). */
  rotasDoPlano?: RotasDoPlano
  /** A última troca de cartão (recado de troca em confirmação ou não concluída). */
  lerUltimaTroca?: () => Promise<UltimaTrocaNaTela>
}) {
  const [tela, setTela] = useState(inicial)
  const [confirmando, setConfirmando] = useState(false)
  const [enviando, setEnviando] = useState(false)
  // A tela "Subir para o Completo" ocupa a folha no lugar dos dados da assinatura.
  const [subindo, setSubindo] = useState(false)
  // Saiu da tela de subir com o pagamento da diferença ainda sem resposta (só nesta sessão).
  const [subidaEmCurso, setSubidaEmCurso] = useState(false)

  // Volta da troca de cartão (`/assinar/cartao`): o recado sai uma vez e o endereço fica limpo.
  useEffect(() => {
    const endereco = new URL(window.location.href)
    if (endereco.searchParams.get('cartao') !== 'trocado') return
    avisar.sucesso('Cartão trocado.', 'As próximas cobranças da assinatura saem do cartão novo.')
    endereco.searchParams.delete('cartao')
    window.history.replaceState(window.history.state, '', endereco.toString())
  }, [])

  // A última troca de cartão (só de quem paga no cartão): o recado sai se ela não valeu.
  const [ultimaTroca, setUltimaTroca] = useState<UltimaTrocaNaTela>(null)
  const noCartao = tela.meio === 'cartao'
  useEffect(() => {
    if (!noCartao) return
    let ativo = true
    lerUltimaTroca().then(
      (ultima) => {
        if (ativo) setUltimaTroca(ultima)
      },
      // Sem a leitura, a tela segue sem o recado.
      () => undefined,
    )
    return () => {
      ativo = false
    }
  }, [noCartao, lerUltimaTroca])

  function mudar(resposta: AssinaturaNaTela) {
    // As rotas não leem o histórico: as parcelas do último pagamento continuam as que a tela tinha.
    const nova = { ...resposta, parcelasDoUltimoPagamento: tela.parcelasDoUltimoPagamento }
    setTela(nova)
    aoMudar?.(nova)
  }

  if (tela.situacao === 'isenta') {
    return (
      <div className="grid justify-items-start gap-2">
        <Badge variant="ouro">Conta isenta</Badge>
        <p>{tela.explicacao}</p>
      </div>
    )
  }

  async function confirmarCancelamento(resposta: RespostaDaJanela) {
    setEnviando(true)
    try {
      // A pergunta é opcional: sem resposta, o cancelamento segue igual.
      const nova = await cancelar(tela.meio, resposta)
      mudar(nova)
      if (tela.ciclo === 'anual') {
        avisar.sucesso('Assinatura anual cancelada.', 'A renovação não vai acontecer.')
      } else {
        avisar.sucesso('Assinatura cancelada.', 'Não haverá novas cobranças.')
      }
    } catch (falha) {
      avisar.erro('Não foi possível cancelar.', mensagemDoErro(falha))
      // A janela fecha; o usuário lê o motivo e tenta de novo se quiser.
    } finally {
      setEnviando(false)
      setConfirmando(false)
    }
  }

  async function ficarComODesconto(comentario?: string) {
    setEnviando(true)
    try {
      const nova = await aceitarOferta(comentario)
      mudar(nova)
      setConfirmando(false)
      avisar.sucesso(
        'Pronto, você continua no PJ Closer.',
        nova.desconto?.meio === 'pix_automatico'
          ? `Depois de cada uma das 2 próximas parcelas, a equipe PJ Closer devolve ${formatarReais(nova.desconto.descontoCentavos)} por Pix. Nada foi cancelado.`
          : 'As 2 próximas mensalidades saem com 30% de desconto. Nada foi cancelado.',
      )
    } catch (falha) {
      avisar.erro('Não foi possível aplicar o desconto.', mensagemDoErro(falha))
    } finally {
      setEnviando(false)
    }
  }

  async function pausarAsCampanhas(campanhas: string[]) {
    setEnviando(true)
    try {
      await pausar(campanhas)
      setConfirmando(false)
      avisar.sucesso(
        campanhas.length === 1 ? 'Campanha pausada.' : 'Campanhas pausadas.',
        'Nenhuma empresa nova é abordada até você retomar. Sua assinatura continua.',
      )
    } catch (falha) {
      avisar.erro('Não foi possível pausar.', mensagemDoErro(falha))
    } finally {
      setEnviando(false)
    }
  }

  /** A renovação recusada foi paga (aqui, em outra aba ou pela tentativa automática). */
  async function aoPagarARenovacao(comoFoi: 'pago' | 'ja_estava') {
    try {
      mudar(await pedir<AssinaturaNaTela>('/api/assinatura'))
    } catch {
      // Sem a leitura nova, a folha fica como estava; a próxima abertura mostra a situação certa.
    }
    if (comoFoi === 'pago') {
      avisar.sucesso('Pagamento aprovado.', 'Sua assinatura está em dia.')
    } else {
      avisar.sucesso('Sua assinatura já está em dia.', 'O pagamento entrou. Nada mais foi cobrado.')
    }
  }

  if (subindo) {
    return (
      <SubirParaOCompleto
        rotas={rotasDoPlano}
        aoMudar={mudar}
        aoVoltar={(pendente) => {
          setSubindo(false)
          setSubidaEmCurso(pendente)
          // A folha volta com a situação de agora (o pagamento pode ter entrado no caminho).
          rotasDoPlano
            .lerAssinatura()
            .then(mudar)
            .catch(() => undefined)
        }}
      />
    )
  }

  const temAssinatura = tela.situacao !== 'sem_assinatura'
  // Só vem com a chave dos planos ligada: sem ele, a folha é a de antes da seção 20.
  const planos = temAssinatura ? tela.planos : undefined
  const anual = tela.ciclo === 'anual'
  // O pagamento do ano em curso: a data e em quantas vezes saiu.
  const pago = anual ? ultimoPagamentoPago(historico) : null
  const pagoNoAnual = pago?.ciclo === 'anual' ? pago : null
  const parcelasPagas = ehParcelasDoAnual(tela.parcelasDoUltimoPagamento)
    ? tela.parcelasDoUltimoPagamento
    : 1
  const rotuloDeAssinar =
    tela.situacao === 'sem_assinatura'
      ? 'Assinar o PJ Closer'
      : tela.situacao === 'aguardando_pagamento'
        ? 'Concluir o pagamento'
        : 'Voltar a assinar'

  return (
    <div className="grid gap-5">
      <section className="grid gap-4">
        <div className="grid justify-items-start gap-2">
          <h3 className="sr-only">Situação</h3>
          <Badge variant={tela.tom}>{tela.rotulo}</Badge>
          <p>{tela.explicacao}</p>
        </div>

        {temAssinatura || emTeste(tela) ? (
          <dl className="grid gap-4 sm:grid-cols-2">
            {emTeste(tela) && tela.trialAte ? (
              <Dado nome="Período de teste até">{formatarDia(tela.trialAte)}</Dado>
            ) : null}
            {temAssinatura && tela.precoCentavos !== null ? (
              anual ? (
                <Dado nome="Plano">
                  {planos ? `${nomeDoPlano(planos)} anual` : 'Anual'},{' '}
                  {formatarReais(tela.precoCentavos)}
                </Dado>
              ) : (
                <>
                  {planos ? <Dado nome="Plano">{nomeDoPlano(planos)}</Dado> : null}
                  <Dado nome="Preço">{formatarReais(tela.precoCentavos)} por mês</Dado>
                </>
              )
            ) : null}
            {pagoNoAnual ? (
              <Dado nome="Pago em">
                {formatarData(pagoNoAnual.em)},{' '}
                {parcelasPagas > 1
                  ? textoDasParcelas(parcelasPagas, pagoNoAnual.valorCentavos)
                  : formatarReais(pagoNoAnual.valorCentavos)}
              </Dado>
            ) : null}
            {tela.proximoVencimentoEm ? (
              anual ? (
                <Dado nome="Renova em">
                  {formatarData(tela.proximoVencimentoEm)},{' '}
                  {formatarReais(tela.precoCentavos ?? PRECO_ANUAL_CENTAVOS)} à vista
                </Dado>
              ) : (
                <Dado nome="Próximo vencimento">{formatarDia(tela.proximoVencimentoEm)}</Dado>
              )
            ) : null}
            {tela.meio ? <Dado nome="Forma de pagamento">{NOME_DO_MEIO[tela.meio]}</Dado> : null}
            {tela.acessoAte ? <Dado nome="Funciona até">{formatarDia(tela.acessoAte)}</Dado> : null}
            {tela.novaTentativaEm ? (
              <Dado nome="Nova tentativa de cobrança">{formatarDia(tela.novaTentativaEm)}</Dado>
            ) : null}
            {tela.leituraAte ? (
              <Dado nome="Ler e responder até">{formatarDia(tela.leituraAte)}</Dado>
            ) : null}
            {tela.desconexaoEm ? (
              <Dado nome="Número desconectado em">{formatarDia(tela.desconexaoEm)}</Dado>
            ) : null}
            {tela.desconto ? (
              <div className="sm:col-span-2">
                <Dado nome="Desconto">
                  <span className="grid gap-0.5">
                    <span>{textoDoDesconto(tela.desconto)}</span>
                    <span className="text-muted-foreground font-normal">
                      {detalheDoDesconto(tela.desconto, tela.precoCentavos)}
                    </span>
                  </span>
                </Dado>
              </div>
            ) : null}
          </dl>
        ) : null}

        {noCartao ? <RecadoDaTroca ultima={ultimaTroca} /> : null}

        {podeTrocarOCartao(tela) ? (
          <Link
            href={TELA_DA_TROCA_DE_CARTAO}
            className={buttonVariants({ variant: 'link', className: 'justify-self-start' })}
          >
            Trocar cartão
          </Link>
        ) : null}

        {planos ? <DescidaMarcadaNaFolha tela={tela} rotas={rotasDoPlano} aoMudar={mudar} /> : null}

        {tela.situacao === 'em_tentativa' && tela.meio === 'cartao' && !tela.cancelada ? (
          <PagarRenovacao aoFicarEmDia={aoPagarARenovacao} />
        ) : null}

        {tela.podeAssinar ? (
          <Link href="/assinar" className={buttonVariants()}>
            {rotuloDeAssinar}
          </Link>
        ) : null}

        {planos ? (
          <ConviteParaSubir
            tela={tela}
            subidaEmCurso={subidaEmCurso}
            aoAbrir={() => setSubindo(true)}
          />
        ) : null}
      </section>

      {temAssinatura ? (
        <section className="grid gap-2 border-t pt-4">
          <h3>Pagamentos</h3>
          {historico.length === 0 ? (
            <p className="text-muted-foreground">
              Nenhum pagamento ainda. Cada cobrança aparece aqui.
            </p>
          ) : (
            <ul className="divide-y" aria-label="Histórico de pagamentos">
              {historico.map((pagamento) => (
                <li
                  key={pagamento.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="font-semibold">{formatarDia(pagamento.em)}</p>
                    {pagamento.meio || pagamento.tipo === 'subida_de_plano' ? (
                      <p className="text-muted-foreground">
                        {[
                          pagamento.tipo === 'subida_de_plano' ? 'Subida para o Completo' : null,
                          pagamento.meio ? NOME_DO_MEIO[pagamento.meio] : null,
                          pagamento.parcelas > 1 ? `${pagamento.parcelas}x` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <span>{formatarReais(pagamento.valorCentavos)}</span>
                    {/* Subida paga que não mudou o plano: o valor volta à mão (seção 20). */}
                    {pagamento.subidaValeu === false ? (
                      <Badge variant="atencao">Será devolvido</Badge>
                    ) : (
                      <Badge variant={pagamento.tom}>{pagamento.rotulo}</Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {tela.podeCancelar ? (
        <section className="grid justify-items-start gap-1 border-t pt-4">
          {planos ? <MudarParaOEssencial tela={tela} rotas={rotasDoPlano} aoMudar={mudar} /> : null}
          <p className="text-muted-foreground">
            Você cancela aqui mesmo, sem falar com ninguém. Não há multa.
          </p>
          <Button variant="link-perigo" onClick={() => setConfirmando(true)}>
            Cancelar assinatura
          </Button>
        </section>
      ) : null}

      {tela.podeCancelar ? (
        <JanelaDoCancelamento
          aberta={confirmando}
          aoMudar={setConfirmando}
          tela={tela}
          janela={janela}
          adicionaisEmVigor={adicionaisEmVigor}
          enviando={enviando}
          aoCancelar={confirmarCancelamento}
          aoAceitarOferta={ficarComODesconto}
          aoPausar={pausarAsCampanhas}
          aoRevisarOferta={aoRevisarOferta}
        />
      ) : null}
    </div>
  )
}

type DescontoNaTela = NonNullable<AssinaturaNaTela['desconto']>

/** "30% nas próximas 2 mensalidades" (cartão) ou "30% de volta nas próximas 2 parcelas" (Pix). */
function textoDoDesconto(desconto: DescontoNaTela): string {
  const pix = desconto.meio === 'pix_automatico'
  const nome = pix ? 'parcela' : 'mensalidade'
  const quantas =
    desconto.restantes === 1 ? `na próxima ${nome}` : `nas próximas ${desconto.restantes} ${nome}s`
  if (!pix) return `30% ${quantas}`
  return desconto.restantes > 0 ? `30% de volta ${quantas}` : '30% de volta da última parcela paga'
}

function detalheDoDesconto(desconto: DescontoNaTela, preco: number | null): string {
  if (desconto.meio === 'cartao') {
    const depois = preco !== null ? ` Depois, volta a ${formatarReais(preco)}.` : ''
    return `${formatarReais(desconto.precoComDescontoCentavos)} cada.${depois}`
  }
  const cheia = preco !== null ? formatarReais(preco) : 'o valor de sempre'
  const caminho =
    desconto.aDevolver === 0
      ? ''
      : desconto.aDevolver === 1
        ? ' Uma devolução está a caminho.'
        : ` ${desconto.aDevolver} devoluções estão a caminho.`
  return `A parcela continua de ${cheia}; depois que cada uma for paga, o fundador devolve ${formatarReais(desconto.descontoCentavos)} por Pix em até ${desconto.diasUteisParaDevolver} dias úteis.${caminho}`
}
