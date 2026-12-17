// Troca do meio de pagamento ao assinar ou voltar a assinar (do cartão para o Pix Automático ou do
// Pix para o cartão). A T15 (`trocarMeio`) só limpa o vínculo no nosso banco; quem encerra a
// recorrência no provedor antigo é esta função, ANTES da troca, para nenhum dos dois cobrar em dobro.
//
// - Pix Automático antigo (Woovi): a recorrência é cancelada na Woovi. Se a autorização já foi dada
//   numa reserva (a primeira parcela está chegando), não troca: o pagamento em curso decide.
// - Cartão antigo (AbacatePay): a recorrência é nossa; basta apagar o cartão guardado (a troca
//   limpa). Se houver cobrança no cartão aberta há pouco (sem resposta ainda), não troca: a
//   conciliação resolve em alguns minutos.
//
// Uso: `conferirTrocaDeMeio` antes de `reservarVaga` (que, numa reserva no prazo, já grava o meio
// novo) e `prepararTrocaDeMeio` depois dela, antes de abrir a cobrança no meio novo. Idempotente.
import type { D1Database } from '@cloudflare/workers-types'
import { avancarNoTempo, situacaoDaAssinatura, type ConfiguracaoDoPlano } from '../assinatura'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import {
  dadosDaAssinatura,
  repositorioDeAssinaturas,
  type Assinatura,
  type MeioDoAssinante,
} from '../db/repos/assinaturas/assinaturas'
import { ErroDaWoovi, type ClienteWoovi } from './woovi/cliente'
import { conferirParcelasDaRecorrencia } from './woovi/conferencia'
import { WooviNaoConfigurada } from './woovi/dependencias'
import { encerrarRecorrenciaAntiga } from './woovi/encerrar'

/**
 * Cobrança no cartão aberta há menos que isto ainda pode ser aprovada (a conciliação dá a falha por
 * definitiva em 10 minutos): enquanto isso, não troca para o Pix.
 */
export const ESPERA_DA_COBRANCA_NO_CARTAO_MS = 15 * 60_000

export type ResultadoDaTroca =
  /** O meio da assinatura agora é o pedido e nada fica cobrando no provedor antigo. */
  | { resultado: 'pronta' }
  /** Um pagamento pelo meio antigo está em curso: espere a confirmação (ou a falha) antes. */
  | { resultado: 'pagamento_em_andamento'; meioAntigo: MeioDoAssinante }

export interface DependenciasDaTroca {
  d1: D1Database
  contaId: IdConta
  plano?: ConfiguracaoDoPlano
  /** Cliente da Woovi; `null` sem `WOOVI_APP_ID`. Só é exigido se houver Pix antigo para encerrar. */
  woovi: ClienteWoovi | null
}

const AUTORIZACAO_ENCERRADA = new Set(['CANCELED', 'REJECTED'])

function viva(recorrencia: { status: string | null; autorizacao: string | null } | null): boolean {
  return (
    recorrencia !== null &&
    recorrencia.status === 'ACTIVE' &&
    !AUTORIZACAO_ENCERRADA.has(recorrencia.autorizacao ?? '')
  )
}

/**
 * Encerra a recorrência do Pix Automático na Woovi. Já encerrada (ou inexistente) conta como feito.
 * Com `poupandoAutorizada`, uma recorrência já autorizada não é tocada (devolve `autorizada`).
 */
async function encerrarPixAntigo(
  woovi: ClienteWoovi,
  idRecorrencia: string,
  poupandoAutorizada: boolean,
): Promise<'encerrada' | 'autorizada'> {
  const recorrencia = await woovi.obterRecorrencia(idRecorrencia)
  if (!recorrencia || !viva(recorrencia)) return 'encerrada'
  if (poupandoAutorizada && recorrencia.autorizacao === 'APPROVED') return 'autorizada'
  try {
    await woovi.cancelarRecorrencia(recorrencia.id)
  } catch (erro) {
    // Recusa definitiva pode ser "já cancelada": confere antes de desistir.
    if (!(erro instanceof ErroDaWoovi) || erro.incerto) throw erro
    if (viva(await woovi.obterRecorrencia(recorrencia.id))) throw erro
  }
  return 'encerrada'
}

/** Reserva no prazo (a primeira cobrança ainda não entrou). */
function emReserva(a: Assinatura, agora: Instante): boolean {
  return (
    situacaoDaAssinatura(avancarNoTempo(dadosDaAssinatura(a), agora).assinatura) ===
    'aguardando_pagamento'
  )
}

/**
 * Confere, antes de `reservarVaga` (que, numa reserva no prazo, já grava o meio novo), se um
 * pagamento pelo outro meio está em curso; quem chama não segue se estiver.
 * - Cartão: cobrança aberta há menos de `ESPERA_DA_COBRANCA_NO_CARTAO_MS`.
 * - Pix Automático: reserva cuja recorrência já foi autorizada (a primeira parcela está a caminho).
 *
 * A única mudança que faz: indo para o cartão com a assinatura encerrada (reserva vencida, ou
 * encerrada depois de vencer), a recorrência antiga do Pix é encerrada já aqui. A reserva refeita a
 * seguir apaga o vínculo, e `prepararTrocaDeMeio` não a acharia mais: ela ficaria viva na Woovi,
 * podendo cobrar junto com o cartão. Se ela estava autorizada, as parcelas são conferidas antes:
 * a primeira pode ter sido paga sem o aviso chegar.
 */
export async function conferirTrocaDeMeio(
  deps: DependenciasDaTroca,
  meio: MeioDoAssinante,
  agora: Instante,
): Promise<ResultadoDaTroca> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const a = await repo.obter()
  if (!a || a.meio === 'isenta') return { resultado: 'pronta' }

  if (a.provedor === 'abacatepay' && meio !== 'cartao') {
    const recentes = await repo.historico(5)
    const aberta = recentes.some(
      (p) =>
        p.provedor === 'abacatepay' &&
        p.estado === 'pendente' &&
        agora - p.criadoEm < ESPERA_DA_COBRANCA_NO_CARTAO_MS,
    )
    if (aberta) return { resultado: 'pagamento_em_andamento', meioAntigo: 'cartao' }
  }

  if (
    a.provedor === 'woovi' &&
    a.idNoProvedor &&
    meio !== 'pix_automatico' &&
    emReserva(a, agora)
  ) {
    if (!deps.woovi) throw new WooviNaoConfigurada()
    const recorrencia = await deps.woovi.obterRecorrencia(a.idNoProvedor)
    if (recorrencia && viva(recorrencia) && recorrencia.autorizacao === 'APPROVED') {
      return { resultado: 'pagamento_em_andamento', meioAntigo: 'pix_automatico' }
    }
  }

  if (
    a.provedor === 'woovi' &&
    a.idNoProvedor &&
    meio !== 'pix_automatico' &&
    situacaoDaAssinatura(avancarNoTempo(dadosDaAssinatura(a), agora).assinatura) === 'encerrada'
  ) {
    if (!deps.woovi) throw new WooviNaoConfigurada()
    const recorrencia = await deps.woovi.obterRecorrencia(a.idNoProvedor)
    if (recorrencia && viva(recorrencia) && recorrencia.autorizacao === 'APPROVED') {
      const conferida = await conferirParcelasDaRecorrencia(
        { d1: deps.d1, woovi: deps.woovi, plano: deps.plano },
        deps.contaId,
        a.idNoProvedor,
        agora,
      )
      if (conferida.aplicadas > 0) {
        return { resultado: 'pagamento_em_andamento', meioAntigo: 'pix_automatico' }
      }
    }
    await encerrarRecorrenciaAntiga(deps.woovi, a.idNoProvedor, recorrencia)
  }
  return { resultado: 'pronta' }
}

/**
 * Deixa a assinatura no `meio` pedido, encerrando antes o que o meio antigo ainda poderia cobrar.
 * Chame depois de `reservarVaga` (e de `conferirTrocaDeMeio` antes dela). Lança
 * `WooviNaoConfigurada` (ou `ErroDaWoovi`) se há um Pix antigo e a Woovi não pode ser consultada:
 * sem encerrar o Pix, não troca.
 */
export async function prepararTrocaDeMeio(
  deps: DependenciasDaTroca,
  meio: MeioDoAssinante,
  agora: Instante,
): Promise<ResultadoDaTroca> {
  const repo = repositorioDeAssinaturas(deps.d1, deps.contaId)
  const a = await repo.obter()
  if (!a || a.meio === 'isenta') return { resultado: 'pronta' }

  const provedorDoMeio = meio === 'cartao' ? 'abacatepay' : 'woovi'
  const vinculoAntigo = a.provedor !== null && a.provedor !== provedorDoMeio
  if (a.meio === meio && !vinculoAntigo) return { resultado: 'pronta' }

  // Confere de novo (pode ter mudado entre a conferência e a reserva).
  const conferencia = await conferirTrocaDeMeio(deps, meio, agora)
  if (conferencia.resultado !== 'pronta') return conferencia

  // Pix antigo: encerra na Woovi. Na reserva, uma recorrência autorizada é poupada (a conferência
  // acima já barrou esse caso); na volta depois de vencer, a autorização antiga (se ainda valer)
  // não pode cobrar de novo e é cancelada.
  if (a.provedor === 'woovi' && a.idNoProvedor && meio !== 'pix_automatico') {
    if (!deps.woovi) throw new WooviNaoConfigurada()
    const resultado = await encerrarPixAntigo(deps.woovi, a.idNoProvedor, emReserva(a, agora))
    if (resultado === 'autorizada') {
      return { resultado: 'pagamento_em_andamento', meioAntigo: 'pix_automatico' }
    }
  }

  if (a.meio !== meio) {
    await repo.trocarMeio({ meio, agora })
  } else {
    // A reserva no prazo já trocou o meio (`reservarVaga`), mas o vínculo ainda é do provedor
    // antigo: limpa, como a troca faria.
    await repo.vincularProvedor({
      provedor: provedorDoMeio,
      idNoProvedor: null,
      idDoClienteNoProvedor: null,
      agora,
    })
  }
  return { resultado: 'pronta' }
}
