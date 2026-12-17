// POST /api/admin/avisos/revisados: os avisos do provedor recebidos até agora saem dos alertas do
// painel. Grava a auditoria. Só o fundador.
import { comFundador } from '@/lib/sessao'
import { revisarAvisos } from '../../tratadores'

export const POST = comFundador(async (requisicao, { ambiente, contaId }) =>
  revisarAvisos(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
