// POST /api/admin/contas/<id>/envios: pausa ou retoma os envios da conta (motivo `administracao`) e
// grava a auditoria. Só o fundador; a conta-alvo vem da URL e o autor, da sessão.
import { comFundador } from '@/lib/sessao'
import { envios } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const POST = comFundador<Rota>(async (requisicao, { ambiente, contaId }, { params }) =>
  envios(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }, (await params).id),
)
