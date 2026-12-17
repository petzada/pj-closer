// Avisos da AbacatePay e da Woovi do checkout da fase A, e a conciliação dos mandatos do Pix.
// Consumidos pelo módulo `cobranca` do motor (evento `cobranca.aviso` e rotina), antes do
// tratamento herdado: o que não é do checkout (`nao_e_do_checkout`) segue para ele.
//
// Regras (as mesmas do tratamento herdado, `./woovi/processar.ts` e `motor/src/cobranca/avisos.ts`):
// - O corpo do aviso não vale como prova: a cobrança (cartão) ou a parcela e a recorrência (Pix)
//   são lidas no provedor. O pagamento do checkout sai da nossa chave (metadados no cartão,
//   `correlationID` no Pix), e a conta dona dele, da porta entre contas (`PortasDoCheckout`).
// - Idempotente: confirmar e recusar aguentam repetição; os avisos ao fundador têm chave por fato.
// - Erro transitório (provedor fora, parcela ainda não paga) lança: a fila entrega de novo.
// - O que pede gente (valor divergente, pago em dobro, pago sem mandato, devolução, contestação,
//   mandato autorizado sem confirmação) vira aviso ao fundador no Telegram, com a conta e o
//   pagamento. Quem decide e devolve é ele.
//
// As portas no D1 (`PortasDoCheckout`) ficam em `shared/db/repos/checkout/` e são ligadas no motor
// (`motor/src/cobranca/dependencias.ts`).
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { CobrancaNoCartao } from './abacatepay'
import {
  cancelarMandatosPendentes,
  confirmarPagamentoDoCheckout,
  recusarPagamentoDoCheckout,
  type CobrancaNoPix,
  type DependenciasDosMandatos,
  type MandatosPendentesEntreContas,
  type RegistroDoCheckout,
  type ResultadoDaConfirmacao,
} from './checkout'
import { alertaDaConfirmacao, reais, type AlertaAoFundador } from './checkout-alertas'
import { aplicarCobrancaDoCheckoutNoCartao, pagamentoDaCobrancaNoCartao } from './checkout-cartao'
import { pagamentoDoIdentificador } from './checkout-woovi'
import type { ResumoDoAviso } from './woovi/aviso'
import type { ClienteWoovi } from './woovi/cliente'
import { parcelaPaga } from './woovi/processar'

/** O que o checkout precisa do banco fora de uma conta. Implementação no D1: `shared/db/repos/checkout/`. */
export interface PortasDoCheckout {
  /** Conta dona do pagamento (por `entreContas`, só em rotina da plataforma). */
  contaDoPagamento(pagamentoId: string): Promise<IdConta | null>
  registroDaConta(contaId: IdConta): RegistroDoCheckout
  mandatosPendentes: MandatosPendentesEntreContas
}

export interface DependenciasDosAvisosDoCheckout {
  portas: PortasDoCheckout
  /** Consulta e cancelamento dos mandatos (abrir não é usado aqui). */
  pix: CobrancaNoPix
  agora: () => Instante
  alertar: (alerta: AlertaAoFundador) => Promise<void>
}

export type DesfechoDoAviso = { ok: true } | { ok: false; motivo: string }

const OK: DesfechoDoAviso = { ok: true }

/** Avisa o fundador dos mandatos autorizados e sem confirmação há mais de 48 horas. */
async function alertarAutorizados(
  deps: DependenciasDosAvisosDoCheckout,
  contaId: IdConta,
  alertas: string[],
): Promise<void> {
  for (const pagamentoId of alertas) {
    await deps.alertar({
      chave: `checkout-autorizado-sem-confirmacao:${pagamentoId}`,
      texto:
        `Mandato do Pix do checkout autorizado e sem confirmação há mais de 48 horas (conta ` +
        `${contaId}, pagamento ${pagamentoId}). O aviso da Woovi pode ter se perdido: confira a ` +
        'recorrência no painel da Woovi.',
    })
  }
}

/** Conta e dependências dos mandatos do pagamento; `null` (e aviso) se nenhuma conta é dona. */
async function doPagamento(
  deps: DependenciasDosAvisosDoCheckout,
  pagamentoId: string,
  provedor: string,
): Promise<{ contaId: IdConta; mandatos: DependenciasDosMandatos } | null> {
  const contaId = await deps.portas.contaDoPagamento(pagamentoId)
  if (!contaId) {
    await deps.alertar({
      chave: `checkout-sem-conta:${pagamentoId}`,
      texto:
        `Aviso de pagamento (${provedor}) do checkout sem conta: pagamento ${pagamentoId}. ` +
        'Confira no painel do provedor.',
    })
    return null
  }
  return {
    contaId,
    mandatos: { registro: deps.portas.registroDaConta(contaId), pix: deps.pix, agora: deps.agora },
  }
}

async function aplicarConfirmacao(
  deps: DependenciasDosAvisosDoCheckout,
  contaId: IdConta,
  pagamentoId: string,
  confirmacao: ResultadoDaConfirmacao,
  opcoes: { dadoComoNaoEnviado?: boolean } = {},
): Promise<DesfechoDoAviso> {
  const alerta = alertaDaConfirmacao(contaId, pagamentoId, confirmacao, opcoes)
  if (alerta) await deps.alertar(alerta)
  switch (confirmacao.resultado) {
    case 'paga':
    case 'paga_sem_mandato':
    case 'ja_aplicada':
      return OK
    case 'desconhecido':
      return { ok: false, motivo: 'conferir à mão: pagamento do checkout fora do registro' }
    default:
      return { ok: false, motivo: `reembolso manual: checkout ${confirmacao.resultado}` }
  }
}

/** Erro transitório: a fila entrega o aviso de novo. */
export class ProvedorAindaSemResposta extends Error {
  constructor(motivo: string) {
    super(motivo)
    this.name = 'ProvedorAindaSemResposta'
  }
}

/**
 * Aviso da Woovi. `null` quando a recorrência não é do checkout (segue para o tratamento herdado).
 * A devolução e a contestação sem a recorrência no aviso também seguem para o herdado.
 */
export async function tratarAvisoDaWooviNoCheckout(
  deps: DependenciasDosAvisosDoCheckout,
  woovi: ClienteWoovi,
  resumo: ResumoDoAviso,
): Promise<DesfechoDoAviso | null> {
  if (!resumo.idRecorrencia) return null
  const recorrencia = await woovi.obterRecorrencia(resumo.idRecorrencia)
  const pagamentoId = pagamentoDoIdentificador(recorrencia?.identificador ?? null)
  if (!pagamentoId) return null
  const dono = await doPagamento(deps, pagamentoId, 'Woovi')
  if (!dono) return { ok: false, motivo: 'conferir à mão: pagamento do checkout sem conta' }
  const { contaId, mandatos } = dono

  switch (resumo.tipo) {
    case 'pagamento': {
      if (!resumo.idParcela) return { ok: false, motivo: 'aviso sem parcela' }
      const parcela = await woovi.obterParcela(resumo.idParcela)
      if (!parcela) throw new ProvedorAindaSemResposta('a parcela ainda não aparece na Woovi')
      if (parcela.idDaRecorrencia && parcela.idDaRecorrencia !== resumo.idRecorrencia) {
        return { ok: false, motivo: 'conferir à mão: parcela de outra recorrência' }
      }
      if (!parcelaPaga(parcela)) {
        throw new ProvedorAindaSemResposta('a parcela ainda não consta como paga na Woovi')
      }
      const valor = parcela.valorCentavos ?? resumo.valorCentavos
      if (valor === null) return { ok: false, motivo: 'conferir à mão: parcela paga sem valor' }
      const confirmacao = await confirmarPagamentoDoCheckout(mandatos, pagamentoId, valor)
      return aplicarConfirmacao(deps, contaId, pagamentoId, confirmacao)
    }
    case 'falha':
    case 'cancelamento': {
      await recusarPagamentoDoCheckout(mandatos, pagamentoId)
      const pagamento = (await mandatos.registro.listar()).find((p) => p.id === pagamentoId)
      if (resumo.tipo === 'cancelamento' && pagamento?.estado === 'paga') {
        // A pessoa revogou o mandato do pagamento vigente: a renovação (E9.2) não vai cobrar.
        await deps.alertar({
          chave: `checkout-mandato-revogado:${pagamentoId}`,
          texto:
            `O mandato do Pix do checkout pago foi cancelado (conta ${contaId}, pagamento ` +
            `${pagamentoId}). As próximas mensalidades não serão cobradas: fale com a pessoa.`,
        })
      }
      return OK
    }
    case 'devolucao':
    case 'devolucao_rejeitada':
    case 'contestacao':
      await deps.alertar({
        chave: `checkout-${resumo.tipo}:${pagamentoId}:${resumo.evento}:${resumo.referencia ?? ''}`,
        texto:
          `Pix do checkout com ${resumo.tipo.replace('_', ' ')} (${resumo.evento}) na conta ` +
          `${contaId}, pagamento ${pagamentoId}. Nada mudou na assinatura: decida no painel.`,
      })
      return OK
  }
}

/**
 * Cobrança no cartão já lida na AbacatePay. `null` quando não é do checkout (segue para o herdado).
 * Pendente não decide nada: o próximo aviso decide.
 */
export async function tratarCobrancaDoCheckoutNoCartao(
  deps: DependenciasDosAvisosDoCheckout,
  cobranca: CobrancaNoCartao,
): Promise<DesfechoDoAviso | null> {
  const pagamentoId = pagamentoDaCobrancaNoCartao(cobranca)
  if (!pagamentoId) return null
  const dono = await doPagamento(deps, pagamentoId, 'AbacatePay')
  if (!dono) return { ok: false, motivo: 'conferir à mão: pagamento do checkout sem conta' }
  const { contaId, mandatos } = dono

  if (cobranca.status === 'REFUNDED' || cobranca.status === 'UNDER_DISPUTE') {
    await deps.alertar({
      chave: `checkout-cartao-${cobranca.status.toLowerCase()}:${cobranca.id}`,
      texto:
        `Cartão do checkout ${cobranca.status === 'REFUNDED' ? 'estornado' : 'em contestação'} ` +
        `(${reais(cobranca.amount)}, conta ${contaId}, pagamento ${pagamentoId}). Nada mudou na ` +
        'assinatura: decida no painel.',
    })
    return OK
  }
  const aplicado = await aplicarCobrancaDoCheckoutNoCartao(mandatos, pagamentoId, cobranca)
  if (!aplicado) return { ok: false, motivo: `cobrança do checkout ainda ${cobranca.status}` }
  if (aplicado.tipo === 'recusa') return OK
  return aplicarConfirmacao(deps, contaId, pagamentoId, aplicado.confirmacao, {
    dadoComoNaoEnviado: aplicado.dadoComoNaoEnviado,
  })
}

export interface ResumoDaConciliacaoDoCheckout {
  contas: number
  cancelados: number
  falharam: number
  alertas: number
}

/**
 * Rotina: repassa os mandatos pendentes de todas as contas (o que a chamada depois de iniciar,
 * confirmar ou recusar não conseguiu cancelar) e avisa o fundador dos autorizados sem confirmação.
 * Não lança por conta: uma falha fica para a próxima rodada.
 */
export async function conciliarMandatosDoCheckout(
  deps: DependenciasDosAvisosDoCheckout,
): Promise<ResumoDaConciliacaoDoCheckout> {
  const resumo: ResumoDaConciliacaoDoCheckout = {
    contas: 0,
    cancelados: 0,
    falharam: 0,
    alertas: 0,
  }
  for (const contaId of await deps.portas.mandatosPendentes.contasComMandatoVivo()) {
    resumo.contas++
    try {
      const resultado = await cancelarMandatosPendentes({
        registro: deps.portas.registroDaConta(contaId),
        pix: deps.pix,
        agora: deps.agora,
      })
      resumo.cancelados += resultado.cancelados.length
      resumo.falharam += resultado.falharam.length
      resumo.alertas += resultado.alertas.length
      await alertarAutorizados(deps, contaId, resultado.alertas)
    } catch (erro) {
      resumo.falharam++
      console.error('conciliação dos mandatos do checkout falhou na conta', {
        contaId,
        erro: erro instanceof Error ? erro.message : String(erro),
      })
    }
  }
  return resumo
}
