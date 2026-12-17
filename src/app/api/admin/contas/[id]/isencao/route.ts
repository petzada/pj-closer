// POST /api/admin/contas/<id>/isencao: isenta a conta da cobrança (ou tira a isenção) e grava a
// auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { comFundador } from '@/lib/sessao'
import { isencao } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  isencao(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }, (await params).id),
)
