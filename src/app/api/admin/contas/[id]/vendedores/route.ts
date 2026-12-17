// POST /api/admin/contas/<id>/vendedores: dá uma vaga de vendedor adicional sem cobrança (seção 16),
// até o teto de 2, e grava a auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { comFundador } from '@/lib/sessao'
import { liberarVaga } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  liberarVaga(
    requisicao,
    { d1: ambiente.DB, agora: Date.now(), autor: contaId },
    (await params).id,
  ),
)
