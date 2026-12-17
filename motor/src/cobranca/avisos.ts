// Processamento do evento `cobranca.aviso` (publicado pela interface depois de conferir a
// autenticidade do aviso e gravá-lo em `avisos_recebidos`). Não confia no corpo do aviso: consulta a
// cobrança na AbacatePay, acha a conta pela nossa chave (`contaDoPagamentoNoProvedor`) e aplica o
// status pela T15. Repetir o mesmo aviso não muda nada: o que vale é o estado da cobrança no
// provedor na hora do processamento, e a T15 amarra cada fato à chave da cobrança. Por isso a
// conferência pode publicar o mesmo aviso de novo horas depois.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../shared/contratos/conta'
import type { Instante } from '../../../shared/contratos/tempo'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { donoDoPagamentoDeAdicional } from '../../../shared/db/repos/adicionais/cobranca'
import { contaDoPagamentoNoProvedor } from '../../../shared/db/repos/assinaturas/assinaturas'
import { contaDaTrocaDeCartao } from '../../../shared/db/repos/assinaturas/trocas-de-cartao'
import { repositorioDeAvisos, type AvisoRecebido } from '../../../shared/db/repos/avisos/avisos'
import { avisarCobrancaSemConta, avisarContestacao } from '../../../shared/db/repos/fundador/avisos'
import {
  PROVEDOR,
  aplicarCobranca,
  aplicarCobrancaDaTroca,
  aplicarCobrancaDoAdicional,
  chaveDaCobranca,
  ehChaveDaSubida,
  ehChaveDaTroca,
  ehChaveDeAdicional,
  type ApiDaAbacatePay,
  type AvisoDaAbacatePay,
  type CobrancaNoCartao,
  type ResultadoDaAplicacao,
  type ResultadoDaAplicacaoDaTroca,
} from '../../../shared/pagamento/abacatepay'
import { removerConexaoDaContaEncerrada } from './conexao'

export type ResultadoDoAviso =
  ResultadoDaAplicacao | ResultadoDaAplicacaoDaTroca | 'ja_processado' | 'nao_encontrado'

/** Resultados em que o dinheiro entrou e não há o que aplicar: o fundador devolve à mão. */
export const MOTIVO_DO_REEMBOLSO = {
  sem_vaga: 'reembolso manual: cartão pago sem vaga disponível',
  valor_divergente: 'reembolso manual: cartão com valor abaixo do preço da assinatura',
  subida_a_devolver: 'reembolso manual: diferença da subida ao Completo paga e não aplicada',
} as const satisfies Partial<Record<ResultadoDaAplicacao, string>>

/** Eventos de contestação (chargeback) da AbacatePay. */
const CONTESTACAO_ABERTA = 'transparent.disputed'
const CONTESTACAO_PERDIDA = 'transparent.lost'

/**
 * Contestação no cartão: o fundador é avisado no Telegram, uma vez por cobrança e por fase. A
 * aberta não muda nada na assinatura (o aviso com a cobrança ainda `UNDER_DISPUTE` já sai de
 * `aplicarCobranca`, com a mesma chave; aqui entra o aviso que chegou depois de o estado mudar). A
 * perdida chega com a cobrança já `REFUNDED`: o estorno segue a regra de sempre e o aviso diz se a
 * assinatura foi encerrada. O estorno da diferença da subida ao Completo nunca encerra a assinatura
 * (marca a descida para o fim do período, seção 20).
 */
async function avisarDaContestacao(
  d1: D1Database,
  contaId: IdConta,
  chave: string,
  evento: string | null,
  cobranca: CobrancaNoCartao,
  resultado: ResultadoDaAplicacao,
  agora: Instante,
): Promise<void> {
  if (evento !== CONTESTACAO_ABERTA && evento !== CONTESTACAO_PERDIDA) return
  const perdida = evento === CONTESTACAO_PERDIDA
  await avisarContestacao(
    d1,
    contaId,
    {
      provedor: PROVEDOR,
      fase: perdida ? 'perdida' : 'aberta',
      referencia: cobranca.id,
      valorCentavos: cobranca.amount,
      assinaturaEncerrada:
        perdida &&
        !ehChaveDaSubida(chave) &&
        cobranca.status === 'REFUNDED' &&
        (resultado === 'estornado' || resultado === 'repetido'),
    },
    agora,
  )
}

export async function processarAvisoDoCartao(
  deps: {
    d1: D1Database
    api: () => ApiDaAbacatePay
    /** Para remover a conexão na hora quando a cobrança foi estornada. */
    whatsapp: () => Pick<ProvedorWhatsApp, 'removerConexao'>
  },
  aviso: AvisoRecebido,
  agora: Instante,
): Promise<ResultadoDoAviso> {
  const { d1 } = deps
  const avisos = repositorioDeAvisos(d1)
  if (!avisos.pendente(aviso)) return 'ja_processado'

  const corpo = aviso.corpo as Partial<AvisoDaAbacatePay> | null
  const cobrancaId = typeof corpo?.cobrancaId === 'string' ? corpo.cobrancaId : null
  if (!cobrancaId) {
    await avisos.marcarIgnorado(aviso.id, 'aviso sem cobrança no cartão', agora)
    return 'ignorado'
  }

  try {
    const cobranca = await deps.api().obterCobranca(cobrancaId)
    const chave = chaveDaCobranca(cobranca)
    if (cobranca.id !== cobrancaId || !chave) {
      await avisos.marcarIgnorado(aviso.id, 'cobrança sem a chave do PJ Closer', agora)
      return 'ignorado'
    }
    // Vendedor adicional: pagamentos e regras próprios, despachados pelo prefixo da chave. O
    // estorno não remove a conexão aqui (a do vendedor adicional é da V2, pelo estado dele).
    if (ehChaveDeAdicional(chave)) {
      const dono = await donoDoPagamentoDeAdicional(d1, PROVEDOR, chave)
      if (!dono) {
        console.error('aviso da AbacatePay: cobrança de adicional sem conta', {
          avisoId: aviso.id,
          cobrancaId,
          status: cobranca.status,
        })
        if (!cobranca.devMode) {
          await avisarCobrancaSemConta(
            d1,
            {
              cobrancaId,
              valorCentavos: cobranca.amount,
              status: cobranca.status,
              evento: aviso.tipo,
            },
            agora,
          )
        }
        await avisos.marcarIgnorado(aviso.id, 'cobrança não registrada em nenhuma conta', agora)
        return 'ignorado'
      }
      const resultado = await aplicarCobrancaDoAdicional(d1, dono.contaId, chave, cobranca, agora)
      if (aviso.tipo === CONTESTACAO_PERDIDA) {
        await avisarContestacao(
          d1,
          dono.contaId,
          {
            provedor: PROVEDOR,
            fase: 'perdida',
            referencia: cobranca.id,
            valorCentavos: cobranca.amount,
          },
          agora,
        )
      }
      const reembolso =
        resultado === 'sem_vaga' || resultado === 'valor_divergente'
          ? 'reembolso manual: vendedor adicional pago no cartão e não aplicado'
          : null
      if (reembolso) {
        await avisos.marcarIgnorado(aviso.id, reembolso, agora)
        return resultado
      }
      await avisos.marcarProcessado(aviso.id, agora)
      return resultado
    }
    // Validação da troca de cartão (seção 20): fica fora de `pagamentos` e nunca vira fato da
    // assinatura. O estorno dela é a devolução automática: não encerra nada nem remove conexão.
    if (ehChaveDaTroca(chave)) {
      const dono = await contaDaTrocaDeCartao(d1, chave)
      if (!dono) {
        console.error('aviso da AbacatePay: validação de troca de cartão sem conta', {
          avisoId: aviso.id,
          cobrancaId,
          status: cobranca.status,
        })
        if (!cobranca.devMode) {
          await avisarCobrancaSemConta(
            d1,
            {
              cobrancaId,
              valorCentavos: cobranca.amount,
              status: cobranca.status,
              evento: aviso.tipo,
            },
            agora,
          )
        }
        await avisos.marcarIgnorado(aviso.id, 'troca de cartão não registrada', agora)
        return 'ignorado'
      }
      const resultado = await aplicarCobrancaDaTroca(
        { d1, api: deps.api() },
        dono,
        chave,
        cobranca,
        agora,
      )
      // Contestação da validação: o fundador é avisado uma vez por cobrança e por fase (a aberta
      // com a cobrança ainda `UNDER_DISPUTE` já sai de `aplicarCobrancaDaTroca`, com a mesma chave).
      if (aviso.tipo === CONTESTACAO_ABERTA || aviso.tipo === CONTESTACAO_PERDIDA) {
        await avisarContestacao(
          d1,
          dono,
          {
            provedor: PROVEDOR,
            fase: aviso.tipo === CONTESTACAO_PERDIDA ? 'perdida' : 'aberta',
            referencia: cobranca.id,
            valorCentavos: cobranca.amount,
          },
          agora,
        )
      }
      await avisos.marcarProcessado(aviso.id, agora)
      return resultado
    }
    const contaId = await contaDoPagamentoNoProvedor(d1, PROVEDOR, chave)
    if (!contaId) {
      // A chave é nossa e a cobrança não está em conta nenhuma: o dinheiro pode ter entrado sem
      // virar assinatura. O fundador é avisado (uma vez por cobrança); sem lançar, para o aviso não
      // voltar à fila. Cobrança de teste (`devMode`, lido da API) não avisa.
      console.error('aviso da AbacatePay: cobrança do PJ Closer sem conta', {
        avisoId: aviso.id,
        cobrancaId,
        status: cobranca.status,
      })
      if (!cobranca.devMode) {
        await avisarCobrancaSemConta(
          d1,
          {
            cobrancaId,
            valorCentavos: cobranca.amount,
            status: cobranca.status,
            evento: aviso.tipo,
          },
          agora,
        )
      }
      await avisos.marcarIgnorado(aviso.id, 'cobrança não registrada em nenhuma conta', agora)
      return 'ignorado'
    }
    const resultado = await aplicarCobranca(d1, contaId, chave, cobranca, agora)
    await avisarDaContestacao(d1, contaId, chave, aviso.tipo, cobranca, resultado, agora)
    // Dinheiro recebido que não virou assinatura: fica `ignorado` com o motivo começando por
    // "reembolso manual", como na Woovi, para o painel administrativo listar.
    const reembolso = MOTIVO_DO_REEMBOLSO[resultado as keyof typeof MOTIVO_DO_REEMBOLSO]
    if (reembolso) {
      console.error('aviso da AbacatePay pede ação do fundador', {
        avisoId: aviso.id,
        motivo: reembolso,
      })
      await avisos.marcarIgnorado(aviso.id, reembolso, agora)
      return resultado
    }
    // Estorno (reembolso no provedor ou contestação perdida): a instância no WhatsMiau sai na
    // hora. Vale também no aviso repetido, para a tentativa que falhou no provedor ser refeita. O
    // estorno da diferença da subida ao Completo não tira o acesso (seção 20): mesmo numa conta já
    // encerrada por outro motivo, ele não é o estorno que remove a conexão.
    if (cobranca.status === 'REFUNDED' && !ehChaveDaSubida(chave)) {
      await removerConexaoDaContaEncerrada(d1, contaId, deps.whatsapp, agora)
    }
    await avisos.marcarProcessado(aviso.id, agora)
    return resultado
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    await avisos.registrarFalha(aviso.id, mensagem, agora)
    // Volta para a fila e é entregue de novo; se a fila desistir, a conferência dos avisos de
    // pagamento publica outra vez (`motor/src/avisos/conferencia.ts`).
    throw erro
  }
}
