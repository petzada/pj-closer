// Chave dos planos Essencial e Completo pelo painel (`configuracoes.planos`, decisões, seção 20),
// no mesmo padrão da chave do plano anual (`chaveDoPlanoAnualPeloPainel`).
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import { TAMANHO_MAXIMO_DA_JUSTIFICATIVA } from '@shared/contratos/admin'
import type { IdConta } from '@shared/contratos/conta'
import { chaveDosPlanos, mudarChaveDosPlanos } from '@shared/db/repos/assinaturas/planos'

export interface DependenciasDaChaveDosPlanos {
  d1: D1Database
  agora: number
  /** A conta da sessão (o fundador). */
  autor: IdConta
}

const PedidoDaChaveDosPlanos = z.object({
  ligado: z.boolean({ message: 'Informe se os planos ficam ligados.' }),
  justificativa: z
    .string()
    .trim()
    .max(TAMANHO_MAXIMO_DA_JUSTIFICATIVA, {
      message: `A justificativa tem no máximo ${TAMANHO_MAXIMO_DA_JUSTIFICATIVA} caracteres.`,
    })
    .optional(),
})

/**
 * POST /api/admin/planos, com `{ ligado: boolean, justificativa? }`: liga ou desliga os dois planos,
 * com a auditoria gravada junto (`ligar_planos` / `desligar_planos`). Pedido que não muda nada
 * responde 409 e não grava auditoria.
 */
export async function chaveDosPlanosPeloPainel(
  requisicao: Request,
  { d1, agora, autor }: DependenciasDaChaveDosPlanos,
): Promise<Response> {
  let corpo: unknown
  try {
    corpo = await requisicao.json()
  } catch {
    corpo = null
  }
  const lido = PedidoDaChaveDosPlanos.safeParse(corpo)
  if (!lido.success) {
    return Response.json(
      { erro: lido.error.issues[0]?.message ?? 'Pedido inválido.' },
      { status: 400 },
    )
  }
  const valor = lido.data.ligado ? 'ligado' : 'desligado'
  if ((await chaveDosPlanos(d1)) === valor) {
    return Response.json(
      {
        erro: lido.data.ligado ? 'Os planos já estão ligados.' : 'Os planos já estão desligados.',
        motivo: 'sem_mudanca',
      },
      { status: 409 },
    )
  }
  await mudarChaveDosPlanos(d1, valor, autor, agora, lido.data.justificativa || undefined)
  return Response.json({ ok: true, ligado: lido.data.ligado })
}
