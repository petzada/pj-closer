// GET /api/admin/motor: só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { motor } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  motor(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)
