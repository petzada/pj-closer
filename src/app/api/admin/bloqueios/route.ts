// GET /api/admin/bloqueios: consulta e listagem. DELETE: tira um número da lista de bloqueio e
// grava a auditoria. Só o fundador; para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { bloqueios, removerBloqueio } from '../tratadores'

export const GET = comFundador((requisicao, { ambiente }) =>
  bloqueios(requisicao, { d1: ambiente.DB, agora: Date.now() }),
)

export const DELETE = comFundador((requisicao, { ambiente, contaId }) =>
  removerBloqueio(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
