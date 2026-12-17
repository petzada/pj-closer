// O checkout da fase A no módulo de cobrança: o aviso da AbacatePay ou da Woovi que é de um
// pagamento do checkout é tratado aqui (`shared/pagamento/checkout-avisos.ts`), antes do herdado;
// o que não é segue para o tratamento herdado. A rotina repassa os mandatos pendentes do Pix.
//
// As portas no D1 são `registroDoCheckout`, `contaDoPagamentoDoCheckout` e
// `mandatosPendentesEntreContas` (`shared/db/repos/checkout/`), ligadas em `DEPENDENCIAS_PADRAO`.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import { repositorioDeAvisos, type AvisoRecebido } from '../../../shared/db/repos/avisos/avisos'
import { avisarFundador } from '../../../shared/db/repos/fundador/avisos'
import type { ApiDaAbacatePay, AvisoDaAbacatePay } from '../../../shared/pagamento/abacatepay'
import {
  ProvedorAindaSemResposta,
  conciliarMandatosDoCheckout,
  tratarAvisoDaWooviNoCheckout,
  tratarCobrancaDoCheckoutNoCartao,
  type DependenciasDosAvisosDoCheckout,
  type DesfechoDoAviso,
  type PortasDoCheckout,
  type ResumoDaConciliacaoDoCheckout,
} from '../../../shared/pagamento/checkout-avisos'
import { cobrancaNoPixDaWoovi } from '../../../shared/pagamento/checkout-woovi'
import type { ClienteWoovi } from '../../../shared/pagamento/woovi'
import { resumoGravado } from '../../../shared/pagamento/woovi/aviso'

export interface ContextoDoCheckout {
  d1: D1Database
  portas: PortasDoCheckout
  /** `null` sem `WOOVI_APP_ID`. */
  woovi: ClienteWoovi | null
  abacatepay: () => ApiDaAbacatePay
  agora: Instante
}

function dependencias(contexto: ContextoDoCheckout, woovi: ClienteWoovi) {
  const { d1, agora } = contexto
  const deps: DependenciasDosAvisosDoCheckout = {
    portas: contexto.portas,
    pix: cobrancaNoPixDaWoovi({
      woovi,
      agora: () => agora,
      pagadorDaConta: async () => {
        throw new Error('O motor não abre Pix do checkout.')
      },
    }),
    agora: () => agora,
    alertar: async (alerta) => {
      await avisarFundador(d1, alerta, agora)
    },
  }
  return deps
}

function exigirWoovi(contexto: ContextoDoCheckout): ClienteWoovi {
  if (!contexto.woovi)
    throw new Error('WOOVI_APP_ID não configurado: o aviso será tentado de novo.')
  return contexto.woovi
}

/**
 * Trata o aviso se ele for de um pagamento do checkout. `false`: não é (o herdado trata). Lança
 * quando a fila deve entregar de novo (o aviso fica `falhou`).
 */
export async function tratarAvisoDoCheckout(
  contexto: ContextoDoCheckout,
  aviso: AvisoRecebido,
): Promise<boolean> {
  const avisos = repositorioDeAvisos(contexto.d1)
  if (!avisos.pendente(aviso)) return false

  let desfecho: DesfechoDoAviso | null
  try {
    if (aviso.provedor === 'woovi') {
      const resumo = resumoGravado(aviso.corpo)
      if (!resumo?.idRecorrencia) return false
      const woovi = exigirWoovi(contexto)
      desfecho = await tratarAvisoDaWooviNoCheckout(dependencias(contexto, woovi), woovi, resumo)
    } else if (aviso.provedor === 'abacatepay') {
      const corpo = aviso.corpo as Partial<AvisoDaAbacatePay> | null
      if (typeof corpo?.cobrancaId !== 'string') return false
      const cobranca = await contexto.abacatepay().obterCobranca(corpo.cobrancaId)
      if (cobranca.id !== corpo.cobrancaId) return false
      // O cartão não consulta nem cancela mandato; a Woovi só entra se configurada.
      const woovi = contexto.woovi ?? semWoovi
      desfecho = await tratarCobrancaDoCheckoutNoCartao(dependencias(contexto, woovi), cobranca)
    } else {
      return false
    }
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : String(erro)
    await avisos.registrarFalha(aviso.id, mensagem, contexto.agora)
    if (!(erro instanceof ProvedorAindaSemResposta)) {
      console.error('aviso do checkout não tratado', { avisoId: aviso.id, erro: mensagem })
    }
    throw erro
  }
  if (desfecho === null) return false
  if (desfecho.ok) await avisos.marcarProcessado(aviso.id, contexto.agora)
  else await avisos.marcarIgnorado(aviso.id, desfecho.motivo, contexto.agora)
  return true
}

/** Rotina: mandatos pendentes do Pix do checkout em todas as contas. */
export async function rotinaDoCheckout(
  contexto: ContextoDoCheckout,
): Promise<ResumoDaConciliacaoDoCheckout | null> {
  if (!contexto.woovi) return null
  return conciliarMandatosDoCheckout(dependencias(contexto, contexto.woovi))
}

/**
 * Woovi ausente no tratamento do cartão: a confirmação ainda tenta cancelar mandatos pendentes da
 * conta, e sem Woovi cada tentativa falha e fica para a rotina (nada é marcado cancelado).
 */
const semWoovi: ClienteWoovi = new Proxy({} as ClienteWoovi, {
  get(_alvo, nome) {
    if (nome === 'then') return undefined
    return async () => {
      throw new Error('WOOVI_APP_ID não configurado.')
    }
  },
})
