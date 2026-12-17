// Trial que acabou sem pagamento, numa conta que tinha pedido o cancelamento antes de ganhar o
// trial: o pedido volta a valer (decisão do fundador, 18/11/2026). A conta recebe de volta
// `cancelada_em` (a data do pedido original, guardada na auditoria do trial) e `apagar_em` = fim
// do trial + 30 dias; o apagamento em si continua sendo do expurgo (`apagarContasCanceladas`), na
// data marcada. A condição completa e a consulta estão em
// `shared/db/repos/admin/fim-do-trial.ts`, a mesma que o painel usa ao encerrar um trial antes da
// hora.
import type { D1Database } from '@cloudflare/workers-types'
import type { Instante } from '../../../shared/contratos/tempo'
import { reporMarcasDeTrialVencido } from '../../../shared/db/repos/admin/fim-do-trial'
import type { Orcamento } from './orcamento'

/** Devolve o pedido de apagamento às contas cujo trial venceu sem pagamento. Devolve quantas. */
export async function reporApagamentoDepoisDoTrial(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
): Promise<number> {
  if (!orcamento.resta()) return 0
  // Uma consulta só, idempotente: a conta que recebe a marca sai da condição.
  const repostas = await reporMarcasDeTrialVencido(d1, agora)
  orcamento.gastar()
  for (const { contaId, apagarEm } of repostas) {
    console.log(
      JSON.stringify({ rotina: 'manutencao', pedidoDeApagamentoReposto: contaId, apagarEm }),
    )
  }
  return repostas.length
}
