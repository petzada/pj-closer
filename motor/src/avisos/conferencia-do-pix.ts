// Conferência das parcelas do Pix Automático pagas sem aviso (rotina do módulo `avisos`, a cada 5
// minutos, ao lado da conferência dos avisos parados em `conferencia.ts`).
//
// A Woovi tenta entregar o aviso por uns 42 minutos e desiste, e não há como pedir que reenvie:
// sem isto, quem pagou ficava sem acesso (primeira parcela) ou com a assinatura vencendo
// (renovação). Aqui a Woovi é consultada (`GET /api/v1/subscriptions/{id}/installments`) e a
// parcela paga que falta é aplicada pelo mesmo caminho do aviso, idempotente pela parcela
// (`shared/pagamento/woovi/conferencia.ts`).
//
// Parcimônia: a Woovi limita a 10 pedidos por segundo e a proteção Cloudflare dela às vezes
// desafia (403). Cada recorrência é consultada uma vez por hora (a fatia dela entre as 12 rodadas
// da hora); só a reserva aberta há pouco, com a pessoa esperando na tela, é consultada a cada
// rodada. No máximo `LIMITE_DE_CONSULTAS_DO_PIX` consultas por rodada, e um desafio, um 429 ou a
// Woovi sem responder encerra a rodada. Erro da Woovi nunca derruba a rotina: fica no log e a próxima rodada tenta.
import {
  JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS,
  TOLERANCIA_DO_PIX_AUTOMATICO_MS,
} from '../../../shared/assinatura'
import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../../../shared/contratos/tempo'
import {
  recorrenciasDoPixParaConferir,
  type RecorrenciaParaConferir,
} from '../../../shared/db/repos/assinaturas/assinaturas'
import { ErroDaWoovi, clienteDoAmbiente, type ClienteWoovi } from '../../../shared/pagamento/woovi'
import { conferirParcelasDaRecorrencia } from '../../../shared/pagamento/woovi/conferencia'
import type { ContextoDoMotor } from '../modulo'

/** No máximo quantas recorrências consultadas na Woovi por rodada. */
export const LIMITE_DE_CONSULTAS_DO_PIX = 20
/** Intervalo entre as rodadas da rotina do módulo `avisos` (`ROTINAS`, no registro). */
export const INTERVALO_DAS_RODADAS_MS = 5 * MINUTO_MS
/** Rodadas por hora: cada recorrência cai em uma delas. */
export const RODADAS_POR_HORA = HORA_MS / INTERVALO_DAS_RODADAS_MS
/** Reserva aberta há menos que isto é consultada a cada rodada (a pessoa espera na tela). */
export const RESERVA_RECENTE_MS = 2 * HORA_MS
/** Reserva vencida há até isto ainda é consultada: a Woovi cobra depois da nossa validade. */
export const JANELA_DA_RESERVA_VENCIDA_MS = JANELA_DA_RESERVA_PAGA_COM_ATRASO_MS
/** A renovação entra na conferência a partir de um dia antes do fim do período. */
export const ANTECEDENCIA_DA_RENOVACAO_MS = DIA_MS

export interface ResumoDaConferenciaDoPix {
  consultadas: number
  aplicadas: number
  ignoradas: number
  erros: number
  /** A rodada parou antes do fim por desafio ou limite da Woovi. */
  interrompida: boolean
}

/** A fatia da hora (0 a 11) em que a recorrência é consultada. Estável para a mesma assinatura. */
export function fatiaDaHora(assinaturaId: string): number {
  let soma = 0
  for (const letra of assinaturaId) soma = (soma * 31 + letra.charCodeAt(0)) % 1_000_003
  return soma % RODADAS_POR_HORA
}

/** É a vez desta recorrência nesta rodada? */
export function vezDeConferir(r: RecorrenciaParaConferir, agora: Instante): boolean {
  if (
    r.tipo === 'reserva' &&
    r.reservadaEm !== null &&
    agora - r.reservadaEm < RESERVA_RECENTE_MS
  ) {
    return true
  }
  return (
    Math.floor(agora / INTERVALO_DAS_RODADAS_MS) % RODADAS_POR_HORA === fatiaDaHora(r.assinaturaId)
  )
}

/**
 * Desafio da borda, limite de pedidos, ou a Woovi sem responder (tempo-limite, 5xx): insistir na
 * mesma rodada só piora, e 20 esperas de 15 s atrasariam as outras rotinas do mesmo gatilho.
 */
function wooviPediuPausa(erro: unknown): boolean {
  return erro instanceof ErroDaWoovi && (erro.desafio || erro.status === 429 || erro.incerto)
}

export async function conferirPixSemAviso(
  contexto: ContextoDoMotor,
  woovi: ClienteWoovi | null = clienteDoAmbiente(contexto.ambiente),
  opcoes: { espalhar?: boolean } = {},
): Promise<ResumoDaConferenciaDoPix> {
  const resumo: ResumoDaConferenciaDoPix = {
    consultadas: 0,
    aplicadas: 0,
    ignoradas: 0,
    erros: 0,
    interrompida: false,
  }
  // Sem `WOOVI_APP_ID` não há Pix para conferir.
  if (!woovi) return resumo
  const { agora, ambiente } = contexto
  const espalhar = opcoes.espalhar ?? true
  const candidatas = await recorrenciasDoPixParaConferir(ambiente.DB, agora, {
    janelaDaReservaVencidaMs: JANELA_DA_RESERVA_VENCIDA_MS,
    antecedenciaMs: ANTECEDENCIA_DA_RENOVACAO_MS,
    toleranciaMs: TOLERANCIA_DO_PIX_AUTOMATICO_MS,
  })
  for (const r of candidatas) {
    if (espalhar && !vezDeConferir(r, agora)) continue
    if (resumo.consultadas >= LIMITE_DE_CONSULTAS_DO_PIX) break
    resumo.consultadas += 1
    try {
      const feito = await conferirParcelasDaRecorrencia(
        { d1: ambiente.DB, woovi },
        r.contaId,
        r.idRecorrencia,
        agora,
      )
      resumo.aplicadas += feito.aplicadas
      resumo.ignoradas += feito.ignoradas
    } catch (erro) {
      resumo.erros += 1
      console.error('conferência do Pix sem aviso falhou', {
        contaId: r.contaId,
        tipo: r.tipo,
        erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300),
      })
      if (wooviPediuPausa(erro)) {
        resumo.interrompida = true
        break
      }
    }
  }
  if (resumo.aplicadas || resumo.erros) console.warn('conferência do Pix sem aviso', resumo)
  return resumo
}
