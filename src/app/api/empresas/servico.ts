// "Excluir empresa" (tema 1, itens 1 e 2, de `docs/prd.md`), sem sessão nem
// HTTP: recebe a conta (sempre da sessão) e o corpo cru, valida e chama `excluirEmpresa`. A rota
// (`excluir/route.ts`) só liga isto à sessão; os testes chamam direto.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import { excluirEmpresa } from '@shared/db/repos/ocultos/excluir'

export interface DependenciasDaExclusao {
  d1: D1Database
  contaId: IdConta
  agora: number
}

/** Resposta de `POST /api/empresas/excluir`. */
export interface RespostaDaExclusao {
  ok: true
  /** Itens pendentes que saíram da fila (abordagens, retomadas e acompanhamento). */
  itensTirados: number
  /** Conversas encerradas agora com o motivo `excluida`. */
  conversasEncerradas: number
}

export interface ResultadoDaExclusao {
  status: number
  corpo: RespostaDaExclusao | { erro: string }
}

const id = z.string().trim().min(1).max(64)

/**
 * Corpo: `{ leadId }` (lista da busca, item da fila da campanha, cartão "Na fila" do funil) ou
 * `{ conversaId }` (conversa e cartão do funil). Um dos dois, nunca os dois.
 */
const esquema = z.union([z.object({ leadId: id }).strict(), z.object({ conversaId: id }).strict()])

export const PEDIDO_INVALIDO = 'Não entendemos o pedido. Atualize a página e tente de novo.'
export const EMPRESA_INEXISTENTE = 'Esta empresa não está mais na sua conta. Atualize a página.'

export async function excluirEmpresaDaConta(
  deps: DependenciasDaExclusao,
  corpo: unknown,
): Promise<ResultadoDaExclusao> {
  const pedido = esquema.safeParse(corpo)
  if (!pedido.success) return { status: 400, corpo: { erro: PEDIDO_INVALIDO } }
  const resultado = await excluirEmpresa(deps.d1, deps.contaId, pedido.data, deps.agora)
  if (!resultado) return { status: 404, corpo: { erro: EMPRESA_INEXISTENTE } }
  return {
    status: 200,
    corpo: {
      ok: true,
      itensTirados: resultado.itensTirados,
      conversasEncerradas: resultado.conversasEncerradas,
    },
  }
}
