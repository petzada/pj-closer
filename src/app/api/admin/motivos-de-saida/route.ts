// GET /api/admin/motivos-de-saida?dias=30: contagem dos motivos de cancelamento e de reembolso.
// Só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { motivosDeSaida } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  motivosDeSaida(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)
