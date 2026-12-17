// GET /api/admin/acoes: histórico de auditoria das ações do painel. Só o fundador.
import { comFundador } from '@/lib/sessao'
import { acoes } from '../tratadores'

export const GET = comFundador(async (requisicao, { ambiente, contaId }) =>
  acoes(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
