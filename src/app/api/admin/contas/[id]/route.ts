// GET /api/admin/contas/<id>: só o fundador. Para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { conta } from '../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const GET = comFundador<Rota>(async (requisicao, { ambiente }, { params }) =>
  conta(requisicao, { d1: ambiente.DB, agora: Date.now() }, (await params).id),
)
