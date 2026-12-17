// Avisos ao fundador (Telegram) dos desfechos do checkout da fase A que pedem gente: pago (para
// ele saber da venda), pago sem mandato, em dobro, com valor divergente ou de um mandato
// descartado. A chave é única por fato: a resposta da cobrança e o aviso do provedor podem avisar
// o mesmo fato, e ele sai uma vez só.
import { TABELA_DOS_PLANOS } from '../assinatura/planos-da-fase-a'
import type { IdConta } from '../contratos/conta'
import type { PagamentoDoCheckout, ResultadoDaConfirmacao } from './checkout'

export interface AlertaAoFundador {
  /** Única por fato: o mesmo fato não avisa duas vezes. */
  chave: string
  texto: string
}

export function reais(centavos: number): string {
  return `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`
}

function rotulo(pagamento: PagamentoDoCheckout): string {
  const meio = pagamento.pedido.meio === 'pix' ? 'Pix' : 'cartão'
  return `plano ${TABELA_DOS_PLANOS[pagamento.pedido.plano].nome}, ${reais(pagamento.valorCentavos)}, no ${meio}`
}

/**
 * O aviso ao fundador de cada desfecho da confirmação (`null`: nada a avisar).
 * `dadoComoNaoEnviado`: o cartão tinha sido marcado `recusada` porque a cobrança não aparecia na
 * AbacatePay, e a confirmação chegou depois; o aviso diz isso.
 */
export function alertaDaConfirmacao(
  contaId: IdConta,
  pagamentoId: string,
  confirmacao: ResultadoDaConfirmacao,
  opcoes: { dadoComoNaoEnviado?: boolean } = {},
): AlertaAoFundador | null {
  const alerta = alertaBase(contaId, pagamentoId, confirmacao)
  if (!alerta || !opcoes.dadoComoNaoEnviado) return alerta
  return {
    chave: alerta.chave,
    texto:
      `${alerta.texto} Este pagamento tinha sido dado como não enviado (a cobrança não aparecia ` +
      'na AbacatePay) e a confirmação chegou depois.',
  }
}

function alertaBase(
  contaId: IdConta,
  pagamentoId: string,
  confirmacao: ResultadoDaConfirmacao,
): AlertaAoFundador | null {
  const onde = `conta ${contaId}, pagamento ${pagamentoId}`
  switch (confirmacao.resultado) {
    case 'paga':
      return {
        chave: `checkout-pago:${pagamentoId}`,
        texto: `Checkout pago: ${rotulo(confirmacao.pagamento)} (${onde}).`,
      }
    case 'paga_sem_mandato':
      return {
        chave: `checkout-pago-sem-mandato:${pagamentoId}`,
        texto:
          `Checkout pago com o mandato do Pix já cancelado: ${rotulo(confirmacao.pagamento)} ` +
          `(${onde}). O primeiro envio foi liberado, mas as próximas mensalidades não serão ` +
          'cobradas: reabra a cobrança com a pessoa.',
      }
    case 'paga_em_dobro':
      return {
        chave: `checkout-pago-em-dobro:${pagamentoId}`,
        texto:
          `Checkout pago em dobro: ${rotulo(confirmacao.pagamento)} (${onde}). A conta já tinha ` +
          'outro pagamento pago. Reembolso manual deste.',
      }
    case 'valor_divergente':
      return {
        chave: `checkout-valor-divergente:${pagamentoId}`,
        texto:
          `Checkout pago com valor diferente: esperado ${reais(confirmacao.esperadoCentavos)}, ` +
          `pago ${reais(confirmacao.pagoCentavos)} (${onde}). Nada foi liberado. Confira e ` +
          'faça o reembolso manual.',
      }
    case 'descartada':
      return {
        chave: `checkout-descartado-pago:${pagamentoId}`,
        texto:
          `Pix pago de um mandato descartado do checkout (${onde}). Não cobre nada. Reembolso ` +
          'manual.',
      }
    case 'ja_aplicada':
    case 'desconhecido':
      return null
  }
}
