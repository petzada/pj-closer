// GET /api/admin/visao-geral: só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { visaoGeral } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  visaoGeral(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)
