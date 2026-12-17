// Fila de saída dos avisos ao fundador pelo Telegram: conversa de suporte esperando por ele,
// assinatura nova, número de cliente que caiu ou foi banido, recorrência do Pix que não foi
// cancelada num reembolso, aviso de pagamento que ficou sem resolver, contestação (chargeback,
// MED), devolução de Pix fora do painel e Pix fora do ar no checkout (`falhas-do-pix.ts`). Quem tem
// o fato grava o aviso aqui, já com o texto pronto e uma chave que identifica o fato (o mesmo fato
// vira um aviso só); quem envia é o módulo `alertas` do motor (`shared/telegram`). Gravar o aviso
// nunca lança (é melhor-esforço e não pode derrubar a cobrança nem o monitor de saúde), menos o do
// suporte (`avisarConversaDeSuporte`), que o motor repete até gravar.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gte, isNull, lt } from 'drizzle-orm'
import { percentualNoPreco } from '../../../assinatura/recuperacao'
import type { CicloDaAssinatura, MeioDePagamento } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import { ROTULO_DO_MOTIVO_DO_CASO, type MotivoDoCaso } from '../../../contratos/suporte'
import { vendedorPrincipalDa, type IdVendedor } from '../../../contratos/vendedor'
import { repositorioDeVendedores } from '../vendedores/vendedores'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { global, type Linha } from '../../dono'
import { avisosAoFundador, usuarios } from '../../esquema'

export type AvisoAoFundador = Linha<typeof avisosAoFundador>

/** Tentativas de envio antes de desistir de um aviso. */
export const TENTATIVAS_DO_AVISO = 5
/** Aviso parado há mais que isto não sai mais: chegaria tarde demais para servir. */
export const VALIDADE_DO_AVISO_MS = DIA_MS

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

function reais(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`
}

/** "R$ 342" quando não há centavos; senão como `reais` ("R$ 351,25"). */
function reaisSemCentavosZerados(centavos: number): string {
  return centavos % 100 === 0 ? `R$ ${centavos / 100}` : reais(centavos)
}

/** Uma linha só, sem caracteres de controle (o nome vem do login do Google). */
function emUmaLinha(valor: string | null | undefined, maximo = 80): string {
  return (valor ?? '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maximo)
}

/** "Fulano (fulano@exemplo.com)", do login da conta. */
async function quem(d1: D1Database, contaId: IdConta): Promise<string> {
  const usuario = await global(d1).primeiro(usuarios, eq(usuarios.id, contaId))
  const nome = emUmaLinha(usuario?.nome)
  const email = emUmaLinha(usuario?.email, 120)
  if (nome && email) return `${nome} (${email})`
  return nome || email || `conta ${contaId}`
}

/** Grava o aviso. `true` se entrou agora; `false` se o fato já tinha aviso ou se não deu. */
export async function avisarFundador(
  d1: D1Database,
  aviso: { chave: string; texto: string },
  agora: Instante,
): Promise<boolean> {
  try {
    const novas = await global(d1)
      .inserir(avisosAoFundador, {
        chave: aviso.chave,
        texto: aviso.texto.slice(0, 3500),
        criadoEm: agora,
      })
      .onConflictDoNothing()
      .returning()
    return novas.length > 0
  } catch (erro) {
    console.error('aviso ao fundador: não foi possível gravar', {
      evento: 'aviso_ao_fundador_falhou',
      chave: aviso.chave,
      erro: texto(erro),
    })
    return false
  }
}

const MEIO: Record<MeioDePagamento, string> = {
  cartao: 'cartão',
  pix_automatico: 'Pix Automático',
  isenta: 'isenta',
}

/** Assinatura que acabou de ser paga (primeira vez ou volta). Um aviso por pagamento. */
export async function avisarAssinaturaPaga(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    pagamentoId: string
    valorCentavos: number
    meio: MeioDePagamento
    fundador: boolean
    /** A conta já tinha pago antes: é uma volta, não uma assinatura nova. */
    volta: boolean
    /** Ciclo do pagamento (seção 17). Ausente = mensal. */
    ciclo?: CicloDaAssinatura
    /** Parcelas no cartão (anual). */
    parcelas?: number
    /** Preço gravado na assinatura. No anual, o aviso mostra ele (sem o acréscimo do parcelado). */
    precoCentavos?: number
  },
  agora: Instante,
): Promise<boolean> {
  try {
    const anual = dados.ciclo === 'anual'
    const percentual = dados.volta || anual ? null : percentualNoPreco(dados.valorCentavos)
    const detalhes = anual
      ? // "Assinatura anual: R$ 342 (3x)": o preço do ano, sem o acréscimo das parcelas.
        [
          `Assinatura anual: ${reaisSemCentavosZerados(dados.precoCentavos ?? dados.valorCentavos)} (${dados.parcelas ?? 1}x) no ${MEIO[dados.meio]}`,
        ]
      : [
          `${reais(dados.valorCentavos)} por mês no ${MEIO[dados.meio]}`,
          ...(percentual ? [`oferta de recuperação (${percentual}%)`] : []),
        ]
    return await avisarFundador(
      d1,
      {
        chave: `assinatura:${dados.pagamentoId}`,
        texto: [
          dados.volta ? '💰 Assinatura reativada no PJ Closer' : '💰 Nova assinatura no PJ Closer',
          await quem(d1, contaId),
          detalhes.join(' · '),
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: assinatura paga sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/**
 * Primeira compra de um vendedor adicional (seção 16): "Vendedor adicional: R$ 37". Um aviso por
 * pagamento; a renovação não avisa.
 */
export async function avisarAdicionalPago(
  d1: D1Database,
  contaId: IdConta,
  dados: { pagamentoId: string; valorCentavos: number; meio: MeioDePagamento },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `adicional:${dados.pagamentoId}`,
        texto: [
          `💰 Vendedor adicional: ${reais(dados.valorCentavos)}`,
          await quem(d1, contaId),
          `por mês no ${MEIO[dados.meio]}`,
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: vendedor adicional sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/**
 * Dinheiro de um vendedor adicional que entrou e não pôde ser aplicado (pagamento atrasado sem vaga,
 * vendedor já vencido, assinatura fora do dia, valor abaixo do preço): o fundador devolve à mão.
 * Um aviso por pagamento.
 */
export async function avisarAdicionalParaReembolsar(
  d1: D1Database,
  contaId: IdConta,
  dados: { referencia: string; valorCentavos: number; motivo: string },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `adicional-reembolso:${dados.referencia}`,
        texto: [
          '⚠️ Vendedor adicional pago e não aplicado',
          await quem(d1, contaId),
          `${reais(dados.valorCentavos)} · ${emUmaLinha(dados.motivo, 200)}`,
          'Confira a conta e devolva pelo painel (reembolso do vendedor) ou pelo provedor.',
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: adicional para reembolsar sem aviso', {
      contaId,
      erro: texto(erro),
    })
    return false
  }
}

/**
 * Quem ia cancelar por preço e aceitou os 30% da oferta de permanência para ficar. Um aviso por
 * conta (a oferta é uma por conta).
 */
export async function avisarPermanenciaAceita(
  d1: D1Database,
  contaId: IdConta,
  dados: { meio: MeioDePagamento; precoCentavos: number; descontoCentavos: number },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `permanencia:${contaId}`,
        texto: [
          '🤝 Cancelamento evitado: aceitou 30% por 2 meses',
          await quem(d1, contaId),
          `${reais(dados.precoCentavos)} por mês no ${MEIO[dados.meio]} · desconto de ${reais(dados.descontoCentavos)} em cada uma das 2 próximas mensalidades`,
          ...(dados.meio === 'pix_automatico'
            ? [
                'No Pix, a Woovi cobra o valor cheio: você devolve o desconto depois de cada parcela paga (aparece em Alertas).',
              ]
            : []),
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: permanência sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/**
 * Parcela do Pix Automático paga por quem aceitou os 30% para ficar: o fundador devolve o desconto
 * pelo painel da Woovi. Um aviso por parcela.
 */
export async function avisarDescontoDoPixADevolver(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    descontoId: string
    ordem: number
    parcelas: number
    valorCentavos: number
    pagoCentavos: number
  },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `permanencia-pix:${dados.descontoId}`,
        texto: [
          `💸 Devolver ${reais(dados.valorCentavos)} por Pix (desconto de permanência)`,
          await quem(d1, contaId),
          `Parcela ${dados.ordem} de ${dados.parcelas} paga: ${reais(dados.pagoCentavos)}. Devolva o desconto no painel da Woovi em até 2 dias úteis e marque "Já devolvi" em Alertas.`,
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: desconto do Pix sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/**
 * Parcela do Completo mensal paga acima da tabela (seção 21: R$ 97 fixo para todos). Só acontece no
 * Pix Automático com a recorrência criada num valor maior: a parcela é aceita (o período vale), e o
 * fundador devolve a diferença à mão e troca a recorrência. Um aviso por parcela.
 */
export async function avisarCompletoPagoAcimaDaTabela(
  d1: D1Database,
  contaId: IdConta,
  dados: { pagamentoId: string; pagoCentavos: number; tabelaCentavos: number },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `completo-acima-da-tabela:${dados.pagamentoId}`,
        texto: [
          `💸 Devolver ${reais(dados.pagoCentavos - dados.tabelaCentavos)} por Pix (Completo acima da tabela)`,
          await quem(d1, contaId),
          `A parcela do Completo mensal saiu por ${reais(dados.pagoCentavos)}; a tabela é ${reais(dados.tabelaCentavos)}. Devolva a diferença no painel da Woovi e peça à pessoa um Pix Automático novo no valor da tabela.`,
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: Completo acima da tabela sem aviso', {
      contaId,
      erro: texto(erro),
    })
    return false
  }
}

/** Número de cliente que caiu (ou foi banido pelo WhatsApp). Um aviso por queda. */
export async function avisarNumeroFora(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    chave: string
    banido: boolean
    numero: string | null
    motivo: string | null
    /** O vendedor do número; o nome aparece quando não é o principal. */
    vendedorId?: IdVendedor
  },
  agora: Instante,
): Promise<boolean> {
  try {
    const motivo = emUmaLinha(dados.motivo, 160)
    const vendedor =
      dados.vendedorId && dados.vendedorId !== vendedorPrincipalDa(contaId)
        ? await repositorioDeVendedores(d1, contaId).obter(dados.vendedorId)
        : null
    return await avisarFundador(
      d1,
      {
        chave: `numero:${dados.chave}`,
        texto: [
          dados.banido
            ? '🚫 Número de cliente banido pelo WhatsApp'
            : '⚠️ Número de cliente desconectado',
          await quem(d1, contaId),
          ...(vendedor ? [`Vendedor adicional: ${emUmaLinha(vendedor.nome, 40)}`] : []),
          ...(dados.numero ? [`Número: ${emUmaLinha(dados.numero, 20)}`] : []),
          ...(motivo ? [`Motivo: ${motivo}`] : []),
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: queda de número sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/** Uma conversa que pesou na pausa de proteção: a última mensagem nossa e a última do lead. */
export interface ConversaDaPausa {
  nome: string | null
  nossa: string | null
  doLead: string | null
}

/**
 * Pausa de proteção aplicada a uma conta (recusas ou silêncio), com as conversas que a dispararam,
 * para o fundador conferir se foi falso positivo. Um aviso por pausa.
 */
export async function avisarPausaDeProtecao(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    pausadoEm: number
    motivo: 'recusas' | 'silencio'
    abordagens: number
    conversas: readonly ConversaDaPausa[]
  },
  agora: Instante,
): Promise<boolean> {
  try {
    const linhas = dados.conversas.flatMap((c, i) => [
      '',
      `${i + 1}. ${emUmaLinha(c.nome, 60) || 'lead'}`,
      `   Nós: ${emUmaLinha(c.nossa, 220) || '(sem texto)'}`,
      `   Lead: ${emUmaLinha(c.doLead, 220) || '(sem texto)'}`,
    ])
    return await avisarFundador(
      d1,
      {
        chave: `pausa:${contaId}:${dados.pausadoEm}`,
        texto: [
          dados.motivo === 'recusas'
            ? '⏸️ Campanha pausada por recusas (proteção do número)'
            : '⏸️ Campanha pausada por silêncio (proteção do número)',
          await quem(d1, contaId),
          dados.motivo === 'recusas'
            ? `Recusas explícitas nas últimas ${dados.abordagens} abordagens. Confira se alguma é falso positivo:`
            : `Nenhuma resposta nas últimas ${dados.abordagens} abordagens.`,
          ...linhas,
          '',
          'Volta sozinha em 24 h, com o limite diário reduzido.',
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: pausa de proteção sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/**
 * Reembolso feito pelo painel em que a Woovi não confirmou o cancelamento da recorrência do Pix
 * Automático: a cobrança pode continuar saindo todo mês. Um aviso por recorrência.
 */
export async function avisarRecorrenciaNaoCancelada(
  d1: D1Database,
  contaId: IdConta,
  dados: { idDaRecorrencia: string },
  agora: Instante,
): Promise<boolean> {
  try {
    return await avisarFundador(
      d1,
      {
        chave: `recorrencia:${dados.idDaRecorrencia}`,
        texto: [
          '⚠️ Reembolso feito, mas a recorrência do Pix pode continuar ativa',
          await quem(d1, contaId),
          `Recorrência na Woovi: ${emUmaLinha(dados.idDaRecorrencia, 120)}`,
          'A Woovi não confirmou o cancelamento. Confira e cancele no painel da Woovi, para o cliente não ser cobrado de novo.',
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: recorrência não cancelada sem aviso', {
      contaId,
      erro: texto(erro),
    })
    return false
  }
}

const PROVEDOR_DE_PAGAMENTO: Record<string, string> = {
  abacatepay: 'AbacatePay (cartão)',
  woovi: 'Woovi (Pix Automático)',
}

export type FaseDaContestacao = 'aberta' | 'aceita' | 'rejeitada' | 'cancelada' | 'perdida'

const TITULO_DA_CONTESTACAO: Record<FaseDaContestacao, string> = {
  aberta: '🚨 Contestação aberta num pagamento',
  aceita: '🚨 Contestação aceita: o valor volta para quem pagou',
  rejeitada: 'ℹ️ Contestação rejeitada: o valor continua com o PJ Closer',
  cancelada: 'ℹ️ Contestação cancelada',
  perdida: '🚨 Contestação perdida no cartão',
}

const NAO_MUDOU =
  'A assinatura e o acesso do cliente não mudaram: a decisão é sua. Para encerrar, use Reembolsar com "Só registrar" no painel administrativo.'

function oQueFazerNaContestacao(
  fase: FaseDaContestacao,
  provedor: 'abacatepay' | 'woovi',
  assinaturaEncerrada: boolean,
): string {
  const painel = provedor === 'woovi' ? 'da Woovi' : 'da AbacatePay'
  switch (fase) {
    case 'aberta':
      return `Responda à contestação no painel ${painel} dentro do prazo. ${NAO_MUDOU}`
    case 'aceita':
      return `A Woovi devolve o Pix a quem pagou. ${NAO_MUDOU}`
    case 'perdida':
      return assinaturaEncerrada
        ? 'A AbacatePay devolveu o valor ao titular do cartão. O PJ Closer registrou o estorno e a assinatura foi encerrada, como em todo estorno do cartão.'
        : `Confira a cobrança no painel ${painel}. ${NAO_MUDOU}`
    case 'rejeitada':
    case 'cancelada':
      return 'Nada a fazer: a assinatura segue como estava.'
  }
}

/** Linha da conta nos avisos de pagamento; o aviso pode não ter achado de quem é o pagamento. */
async function contaOuDesconhecida(d1: D1Database, contaId: IdConta | null): Promise<string> {
  return contaId
    ? await quem(d1, contaId)
    : 'Conta não identificada: o pagamento não está entre as assinaturas do PJ Closer.'
}

/**
 * Contestação de um pagamento (chargeback no cartão, MED no Pix). Um aviso por pagamento e por
 * fase. Só avisa: quem decide o que fazer com a assinatura é o fundador.
 */
export async function avisarContestacao(
  d1: D1Database,
  contaId: IdConta | null,
  dados: {
    provedor: 'abacatepay' | 'woovi'
    fase: FaseDaContestacao
    /** Cobrança (`card_...`) ou Pix contestado (`endToEndId`), para achar no painel do provedor. */
    referencia: string
    /** Valor do pagamento registrado no PJ Closer, quando ele foi achado. */
    valorCentavos: number | null
    motivo?: string | null
    /** O estorno já encerrou a assinatura (contestação perdida no cartão). */
    assinaturaEncerrada?: boolean
  },
  agora: Instante,
): Promise<boolean> {
  try {
    const referencia = emUmaLinha(dados.referencia, 120)
    const motivo = emUmaLinha(dados.motivo, 160)
    return await avisarFundador(
      d1,
      {
        chave: `contestacao:${dados.provedor}:${referencia}:${dados.fase}`,
        texto: [
          TITULO_DA_CONTESTACAO[dados.fase],
          await contaOuDesconhecida(d1, contaId),
          [
            PROVEDOR_DE_PAGAMENTO[dados.provedor],
            ...(dados.valorCentavos === null ? [] : [reais(dados.valorCentavos)]),
          ].join(' · '),
          `Referência no provedor: ${referencia}`,
          ...(motivo ? [`Motivo informado: ${motivo}`] : []),
          oQueFazerNaContestacao(dados.fase, dados.provedor, dados.assinaturaEncerrada === true),
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: contestação sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/** O que fazer com a cobrança sem conta, pelo estado dela na AbacatePay. `null`: nada a avisar. */
function cobrancaSemConta(status: string): { titulo: string; acao: string } | null {
  switch (status) {
    case 'PAID':
    case 'APPROVED':
      return {
        titulo: '🚨 Pagamento no cartão sem conta no PJ Closer',
        acao: 'A cobrança traz a chave do PJ Closer, mas nenhuma assinatura a registrou. Confira no painel da AbacatePay quem pagou e, se o dinheiro entrou, ative a assinatura ou devolva o valor.',
      }
    case 'REFUNDED':
      return {
        titulo: 'ℹ️ Estorno de cobrança sem conta no PJ Closer',
        acao: 'O valor já voltou ao cartão: não devolva de novo. A conta pode ter sido apagada; confira no painel da AbacatePay.',
      }
    case 'UNDER_DISPUTE':
      return {
        titulo: '🚨 Contestação de cobrança sem conta no PJ Closer',
        acao: 'Responda à contestação no painel da AbacatePay dentro do prazo. A conta pode ter sido apagada.',
      }
    default:
      // Recusada, pendente, vencida ou cancelada: nenhum dinheiro entrou.
      return null
  }
}

/**
 * Cobrança no cartão com a chave do PJ Closer que não está em nenhuma conta: o dinheiro pode ter
 * entrado sem virar assinatura (ou a conta foi apagada). Um aviso por cobrança e estado (a
 * conferência republica o mesmo aviso). Sem dado do pagador: só a cobrança, o valor, o estado e o
 * evento.
 */
export async function avisarCobrancaSemConta(
  d1: D1Database,
  dados: {
    /** Cobrança (`card_...`), para achar no painel da AbacatePay. */
    cobrancaId: string
    valorCentavos: number
    status: string
    evento: string | null
  },
  agora: Instante,
): Promise<boolean> {
  const situacao = cobrancaSemConta(dados.status)
  if (!situacao) return false
  const cobranca = emUmaLinha(dados.cobrancaId, 120)
  const status = emUmaLinha(dados.status, 40)
  return await avisarFundador(
    d1,
    {
      chave: `cobranca-sem-conta:abacatepay:${status}:${cobranca}`,
      texto: [
        situacao.titulo,
        `AbacatePay · ${reais(dados.valorCentavos)} · ${status}`,
        `Evento: ${emUmaLinha(dados.evento, 80) || 'desconhecido'}`,
        `Referência no provedor: ${cobranca}`,
        situacao.acao,
      ].join('\n'),
    },
    agora,
  )
}

/**
 * Devolução de um Pix de assinatura que o PJ Closer não registrou (feita fora do painel
 * administrativo) ou que a Woovi não concluiu. Um aviso por Pix de devolução. A devolução do
 * reembolso feito pelo painel não passa por aqui: o pagamento já consta reembolsado.
 */
export async function avisarDevolucaoDoPix(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    /** `endToEndId` do Pix de devolução. */
    referencia: string
    valorCentavos: number | null
    /** A devolução não foi concluída (`PIX_TRANSACTION_REFUND_SENT_REJECTED`). */
    rejeitada: boolean
    motivo?: string | null
    /** O pagamento já consta reembolsado no PJ Closer. */
    jaReembolsado: boolean
  },
  agora: Instante,
): Promise<boolean> {
  try {
    const referencia = emUmaLinha(dados.referencia, 120)
    const motivo = emUmaLinha(dados.motivo, 160)
    const oQueFazer = !dados.rejeitada
      ? 'O Pix voltou para o cliente, mas a assinatura e o acesso continuam ativos no PJ Closer. Se a devolução está certa, use Reembolsar com "Só registrar" no painel administrativo: encerra a assinatura e a cobrança recorrente.'
      : dados.jaReembolsado
        ? 'O cliente não recebeu o dinheiro, e no PJ Closer o pagamento já consta como reembolsado. Refaça a devolução no painel da Woovi.'
        : 'O cliente não recebeu o dinheiro. Confira no painel da Woovi e tente de novo. Nada mudou na assinatura.'
    return await avisarFundador(
      d1,
      {
        chave: `devolucao:woovi:${referencia}:${dados.rejeitada ? 'rejeitada' : 'confirmada'}`,
        texto: [
          dados.rejeitada
            ? '🚨 A devolução de um Pix de assinatura não foi concluída'
            : '⚠️ Pix de assinatura devolvido fora do painel do PJ Closer',
          await quem(d1, contaId),
          [
            PROVEDOR_DE_PAGAMENTO.woovi,
            ...(dados.valorCentavos === null ? [] : [reais(dados.valorCentavos)]),
          ].join(' · '),
          `Devolução na Woovi: ${referencia}`,
          ...(motivo ? [`Motivo informado: ${motivo}`] : []),
          oQueFazer,
        ].join('\n'),
      },
      agora,
    )
  } catch (erro) {
    console.error('aviso ao fundador: devolução sem aviso', { contaId, erro: texto(erro) })
    return false
  }
}

/** "40 min", "2 h" ou "3 dias", para o texto dos avisos. */
function haQuanto(ms: number): string {
  const minutos = Math.max(1, Math.round(ms / 60_000))
  if (minutos < 90) return `${minutos} min`
  const horas = Math.round(minutos / 60)
  return horas < 48 ? `${horas} h` : `${Math.round(horas / 24)} dias`
}

/**
 * Aviso (webhook) de pagamento que continua sem resolver depois das novas tentativas: um pagamento,
 * uma recusa, um cancelamento ou um estorno pode não ter chegado à assinatura. Um aviso por aviso
 * recebido (`chave` vem de `chaveDoAvisoSemResolver`). Sem dado do pagador e sem o texto do erro
 * (que pode trazer resposta do provedor): só o provedor, o evento e o que conferir.
 */
export async function avisarAvisoDePagamentoSemResolver(
  d1: D1Database,
  dados: {
    chave: string
    avisoId: string
    provedor: string
    evento: string | null
    /** `true` quando o aviso nunca chegou a ser processado (ficou em `recebido`). */
    nuncaProcessado: boolean
    tentativas: number
    recebidoEm: Instante
    /** O aviso já saiu da janela de novas tentativas: ninguém mais vai processá-lo sozinho. */
    tentativasEncerradas: boolean
  },
  agora: Instante,
): Promise<boolean> {
  const provedor = PROVEDOR_DE_PAGAMENTO[dados.provedor] ?? emUmaLinha(dados.provedor, 40)
  const idade = haQuanto(agora - dados.recebidoEm)
  return await avisarFundador(
    d1,
    {
      chave: dados.chave,
      texto: [
        dados.tentativasEncerradas
          ? '🚨 Aviso de pagamento não resolvido: as tentativas acabaram'
          : '⚠️ Aviso de pagamento sem resolver',
        `Provedor: ${provedor}`,
        `Evento: ${emUmaLinha(dados.evento, 80) || 'desconhecido'}`,
        dados.nuncaProcessado
          ? `Recebido há ${idade} e ainda não processado.`
          : `Recebido há ${idade}; o processamento falhou ${dados.tentativas} vezes.`,
        `Confira no painel do provedor os pagamentos, recusas e estornos desse período e compare com a assinatura do cliente no PJ Closer. O erro está no painel administrativo, nos avisos com falha (aviso ${emUmaLinha(dados.avisoId, 40)}). ${
          dados.tentativasEncerradas
            ? 'O PJ Closer não vai mais tentar processar este aviso: a conferência é manual.'
            : 'O PJ Closer continua tentando por até 3 dias depois da chegada do aviso.'
        }`,
      ].join('\n'),
    },
    agora,
  )
}

export type TipoDoAvisoDeSuporte = 'caso' | 'mensagem' | 'lembrete'

const TITULO_DO_AVISO_DE_SUPORTE: Record<TipoDoAvisoDeSuporte, string> = {
  caso: '🆘 Suporte: caso aberto para você',
  mensagem: '💬 Suporte: mensagem nova do cliente',
  lembrete: '⏰ Suporte sem resposta',
}

/**
 * Conversa de suporte esperando o fundador (decisão do fundador, 08/12/2026, tema 10): caso
 * aberto, mensagem nova do cliente com o caso aberto ou com o fundador no comando, e os lembretes
 * sem resposta. A `chave` vem de `chaveDoAvisoDeSuporte` (uma por número do aviso na espera).
 * Diferente dos outros avisos, lança se não conseguir gravar: o motor tenta de novo (o evento
 * volta à fila e a rotina repete o lembrete) em vez de dar o aviso por dado.
 */
export async function avisarConversaDeSuporte(
  d1: D1Database,
  contaId: IdConta,
  dados: {
    chave: string
    tipo: TipoDoAvisoDeSuporte
    caso: string | null
    motivoDoCaso: MotivoDoCaso | null
    /** O que o atendente pediu ao fundador no caso. */
    pergunta: string | null
    ultimaDoCliente: string | null
    esperandoDesde: Instante
    /** Endereço do app, para o link do painel. */
    siteUrl: string
  },
  agora: Instante,
): Promise<boolean> {
  const site = (dados.siteUrl ?? '').trim().replace(/\/+$/, '') || 'https://pjcloser.com'
  const pergunta = emUmaLinha(dados.pergunta, 300)
  const ultima = emUmaLinha(dados.ultimaDoCliente, 300)
  const titulo =
    dados.tipo === 'lembrete'
      ? `${TITULO_DO_AVISO_DE_SUPORTE.lembrete} há ${haQuanto(agora - dados.esperandoDesde)}`
      : TITULO_DO_AVISO_DE_SUPORTE[dados.tipo]
  const novas = await global(d1)
    .inserir(avisosAoFundador, {
      chave: dados.chave,
      texto: [
        titulo,
        await quem(d1, contaId),
        ...(dados.caso
          ? [
              `Caso ${emUmaLinha(dados.caso, 20)}${
                dados.motivoDoCaso ? ` · ${ROTULO_DO_MOTIVO_DO_CASO[dados.motivoDoCaso]}` : ''
              }`,
            ]
          : []),
        ...(pergunta ? [`Resumo: ${pergunta}`] : []),
        ...(ultima ? [`Cliente: ${ultima}`] : []),
        `Responda em ${site}/admin/suporte`,
      ]
        .join('\n')
        .slice(0, 3500),
      criadoEm: agora,
    })
    .onConflictDoNothing()
    .returning()
  return novas.length > 0
}

/** Avisos que ainda não saíram, do mais antigo ao mais novo (os vencidos ficam de fora). */
export async function avisosPendentes(
  d1: D1Database,
  agora: Instante,
  limite = 20,
): Promise<AvisoAoFundador[]> {
  return await global(d1)
    .selecionar(
      avisosAoFundador,
      and(
        isNull(avisosAoFundador.enviadoEm),
        lt(avisosAoFundador.tentativas, TENTATIVAS_DO_AVISO),
        gte(avisosAoFundador.criadoEm, agora - VALIDADE_DO_AVISO_MS),
      ),
    )
    .orderBy(asc(avisosAoFundador.criadoEm))
    .limit(limite)
}

export async function marcarAvisoEnviado(d1: D1Database, chave: string, agora: Instante) {
  await global(d1).atualizar(
    avisosAoFundador,
    { enviadoEm: agora, erro: null },
    eq(avisosAoFundador.chave, chave),
  )
}

export async function marcarAvisoFalhou(d1: D1Database, aviso: AvisoAoFundador, erro: string) {
  await global(d1).atualizar(
    avisosAoFundador,
    { tentativas: aviso.tentativas + 1, erro: erro.slice(0, 300) },
    eq(avisosAoFundador.chave, aviso.chave),
  )
}
