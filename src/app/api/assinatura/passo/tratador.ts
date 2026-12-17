// POST /api/assinatura/passo { passo, detalhe? }: a tela `/assinar` marca por onde a pessoa passou
// (`passos_do_pagamento`). Responde sempre 204: a medição nunca atrapalha o pagamento. O `contaId`
// sai da sessão.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import {
  detalheLimpo,
  ehPassoDoPagamento,
  repositorioDePassos,
} from '@shared/db/repos/passos/passos'
import { limitador } from '@/lib/limite'

/** Corpo máximo aceito (o pedido real tem poucas dezenas de bytes). */
export const TAMANHO_MAXIMO_DO_PASSO = 2_048
/** Pedidos por conta por minuto, por isolado. Uma visita real fica bem abaixo. */
const limite = limitador(60, 60_000)

export async function marcarPasso(
  requisicao: Request,
  deps: { d1: D1Database; contaId: IdConta; agora: number },
): Promise<Response> {
  const nada = new Response(null, { status: 204 })
  try {
    const texto = await requisicao.text()
    if (texto.length > TAMANHO_MAXIMO_DO_PASSO) return nada
    const corpo = JSON.parse(texto) as { passo?: unknown; detalhe?: unknown }
    if (!ehPassoDoPagamento(corpo.passo)) return nada
    if (!limite.permitir(deps.contaId, deps.agora)) return nada
    await repositorioDePassos(deps.d1, deps.contaId).marcar(
      corpo.passo,
      deps.agora,
      detalheLimpo(corpo.detalhe),
    )
  } catch (erro) {
    console.warn('passo do pagamento não gravado', {
      erro: erro instanceof Error ? erro.message : 'desconhecido',
    })
  }
  return nada
}
