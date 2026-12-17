// GET /api/admin/contas: só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { contas } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  contas(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)
