// GET /api/admin/alertas: só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { alertas } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  alertas(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)
