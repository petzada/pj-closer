// POST /api/admin/contas/<id>/teste: marca ou desmarca a conta de teste (fora dos números do
// painel) e grava a auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { comFundador } from '@/lib/sessao'
import { teste } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  teste(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }, (await params).id),
)
