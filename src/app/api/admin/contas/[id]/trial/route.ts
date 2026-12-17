// POST /api/admin/contas/<id>/trial: concede ou encerra o trial da conta (acesso completo sem pagar
// por um prazo) e grava a auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { comFundador } from '@/lib/sessao'
import { trial } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  trial(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }, (await params).id),
)
