// POST /api/admin/plano-anual, com `{ ligado: boolean, justificativa? }`: liga ou desliga a venda do
// plano anual (`configuracoes.plano_anual`, decisões, seção 17), sem deploy e com auditoria
// (`ligar_plano_anual` / `desligar_plano_anual`). Só o fundador; para qualquer outra conta a rota
// não existe (404). O autor da auditoria é a conta da sessão.
import { comFundador } from '@/lib/sessao'
import { chaveDoPlanoAnualPeloPainel } from '../tratadores'

export const POST = comFundador(async (requisicao, { ambiente, contaId }) =>
  chaveDoPlanoAnualPeloPainel(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
