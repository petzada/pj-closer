// Conferência dos avisos parados (rotina do módulo `avisos`, a cada 5 minutos).
//
// WhatsApp: a entrada grava o aviso e só depois publica na fila. Se o provedor desiste de esperar e
// cancela o pedido entre as duas coisas, a linha fica em `recebido` e nunca chega ao consumidor (o
// WhatsMiau não reenvia). Medido em 18/11/2026: um pedido cancelado deixou uma mensagem recebida
// parada. Aqui esses avisos são publicados de novo. Processar duas vezes é inofensivo (cada passo é
// idempotente), então republicar na dúvida é o lado seguro.
//
// Pagamento (AbacatePay e Woovi): além do `recebido` que nunca foi publicado, o aviso que falhou em
// todas as entregas da fila (provedor fora do ar, parcela que ainda não consta paga) ficava
// `falhou` para sempre: a fila não tem fila de mensagens mortas. Aqui ele volta para a fila, com
// espera crescente, por até 3 dias; o que continua sem resolver vira um aviso ao fundador no
// Telegram. Fica nesta rotina, e não na do módulo `cobranca`, porque esta roda a cada 5 minutos e
// a de cobrança de hora em hora: quem pagou não espera uma hora pelo acesso.
import type { EventoDoMotor } from '../../../shared/contratos/eventos'
import {
  chaveDoAvisoSemResolver,
  repositorioDeAvisos,
} from '../../../shared/db/repos/avisos/avisos'
import { avisarAvisoDePagamentoSemResolver } from '../../../shared/db/repos/fundador/avisos'
import type { ContextoDoMotor } from '../modulo'

/** Parado há mais que isto: a fila já teria entregado (o eco espera só 15 s). */
export const REPUBLICAR_APOS_MS = 2 * 60_000
/** Mais antigo que isto já não vale a pena: a conversa seguiu sem ele. */
export const JANELA_DA_CONFERENCIA_MS = 24 * 60 * 60_000
/** No máximo quantos avisos por rodada. */
export const LIMITE_DA_CONFERENCIA = 100

/**
 * Aviso de pagamento em `recebido` há mais que isto nunca chegou ao consumidor: a fila entrega em
 * segundos e o processamento leva poucos segundos.
 */
export const PAGAMENTO_RECEBIDO_PARADO_APOS_MS = 3 * 60_000
/**
 * Aviso de pagamento em `falhou` sem falha nova há mais que isto: a fila desistiu. As novas
 * entregas saem com 30 s, 1, 2, 4 e 8 min de atraso (`atrasoDaNovaTentativa` no motor, com
 * `max_retries: 5`): o ciclo todo leva 15,5 min e o maior intervalo entre duas falhas é de 8 min.
 * Com 20 min sem falha nova não há mais entrega pendente na fila.
 */
export const PAGAMENTO_FALHOU_PARADO_APOS_MS = 20 * 60_000
/**
 * Até quando o aviso de pagamento volta para a fila: 3 dias cobrem um fim de semana com o provedor
 * (ou a nossa chave) fora do ar. Depois disso o estado no provedor já pode ter mudado de novo
 * (nova cobrança, estorno) e quem resolve é o fundador, que foi avisado bem antes.
 */
export const JANELA_DOS_PAGAMENTOS_MS = 72 * 60 * 60_000
/**
 * Sem resolver há mais que isto, o fundador é avisado (uma vez por aviso). Com as esperas acima, em
 * 2 horas o aviso que falhou já voltou para a fila pelo menos 2 vezes (umas 18 tentativas de
 * processamento). As republicações continuam até o fim da janela.
 */
export const AVISAR_FUNDADOR_APOS_MS = 2 * 60 * 60_000
/** Por quanto tempo depois da janela o aviso ainda gera o alerta (rotina parada, aviso antigo). */
export const FOLGA_DO_ALERTA_MS = 24 * 60 * 60_000
/** No máximo quantos avisos de pagamento republicados (e quantos alertas) por rodada. */
export const LIMITE_DOS_PAGAMENTOS = 50

async function republicarAvisosDoWhatsApp(contexto: ContextoDoMotor): Promise<number> {
  const { agora, ambiente } = contexto
  const parados = await repositorioDeAvisos(ambiente.DB).parados(
    'whatsmiau',
    agora - JANELA_DA_CONFERENCIA_MS,
    agora - REPUBLICAR_APOS_MS,
    LIMITE_DA_CONFERENCIA,
  )
  for (const { id } of parados) {
    const evento: EventoDoMotor = { tipo: 'aviso.recebido', avisoId: id }
    await ambiente.FILA_AVISOS.send(evento)
  }
  if (parados.length) console.warn('avisos parados publicados de novo', { total: parados.length })
  return parados.length
}

export interface ResumoDaConferenciaDePagamentos {
  republicados: number
  alertas: number
}

/**
 * Avisos de pagamento parados voltam para a fila (`cobranca.aviso`) e os que continuam sem resolver
 * geram um aviso ao fundador. Republicar é inofensivo: o módulo `cobranca` confere o estado atual
 * no provedor antes de aplicar e cada fato é amarrado ao pagamento (ver `motor/src/cobranca`).
 */
export async function conferirAvisosDePagamento(
  contexto: ContextoDoMotor,
): Promise<ResumoDaConferenciaDePagamentos> {
  const { agora, ambiente } = contexto
  const avisos = repositorioDeAvisos(ambiente.DB)

  const parados = await avisos.pagamentosParaRepublicar({
    agora,
    desde: agora - JANELA_DOS_PAGAMENTOS_MS,
    esperaDoRecebidoMs: PAGAMENTO_RECEBIDO_PARADO_APOS_MS,
    esperaDoFalhouMs: PAGAMENTO_FALHOU_PARADO_APOS_MS,
    limite: LIMITE_DOS_PAGAMENTOS,
  })
  for (const { id } of parados) {
    const evento: EventoDoMotor = { tipo: 'cobranca.aviso', avisoId: id }
    await ambiente.FILA_AVISOS.send(evento)
    // Depois de publicar: se a marca falhar, o pior caso é publicar de novo na próxima rodada.
    await avisos.marcarRepublicado(id, agora)
  }
  if (parados.length) {
    console.warn('avisos de pagamento publicados de novo', {
      total: parados.length,
      nuncaProcessados: parados.filter((p) => p.estado === 'recebido').length,
    })
  }

  const semResolver = await avisos.pagamentosSemResolver(
    agora - JANELA_DOS_PAGAMENTOS_MS - FOLGA_DO_ALERTA_MS,
    agora - AVISAR_FUNDADOR_APOS_MS,
    LIMITE_DOS_PAGAMENTOS,
  )
  let alertas = 0
  for (const aviso of semResolver) {
    console.error('aviso de pagamento sem resolver', {
      avisoId: aviso.id,
      provedor: aviso.provedor,
      evento: aviso.tipo,
      estado: aviso.estado,
      tentativas: aviso.tentativas,
    })
    const gravado = await avisarAvisoDePagamentoSemResolver(
      ambiente.DB,
      {
        chave: chaveDoAvisoSemResolver(aviso.id),
        avisoId: aviso.id,
        provedor: aviso.provedor,
        evento: aviso.tipo,
        nuncaProcessado: aviso.estado === 'recebido',
        tentativas: aviso.tentativas,
        recebidoEm: aviso.recebidoEm,
        // Fora da janela o aviso não volta mais para a fila: o texto diz que a conferência é manual.
        tentativasEncerradas: agora - aviso.recebidoEm > JANELA_DOS_PAGAMENTOS_MS,
      },
      agora,
    )
    if (gravado) alertas += 1
  }
  return { republicados: parados.length, alertas }
}

/**
 * Rotina do módulo `avisos`. As duas conferências são independentes: a falha de uma não impede a
 * outra, e o primeiro erro sobe no fim para o motor registrar. Devolve quantos avisos voltaram
 * para a fila.
 */
export async function republicarAvisosParados(contexto: ContextoDoMotor): Promise<number> {
  let total = 0
  const erros: unknown[] = []
  try {
    total += await republicarAvisosDoWhatsApp(contexto)
  } catch (erro) {
    erros.push(erro)
  }
  try {
    total += (await conferirAvisosDePagamento(contexto)).republicados
  } catch (erro) {
    erros.push(erro)
  }
  if (erros.length > 0) throw erros[0]
  return total
}
