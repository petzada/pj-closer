// POST /api/admin/receita, com `{ ligada: boolean, justificativa? }`: liga ou desliga a chave das
// empresas novas da Receita (`configuracoes.receita_ligada`), com auditoria (`ligar_receita` /
// `desligar_receita`). Só o fundador; para qualquer outra conta a rota não existe (404). O autor da
// auditoria é a conta da sessão.
import { comFundador } from '@/lib/sessao'
import { chaveDaReceita } from '../tratadores'

export const POST = comFundador(async (requisicao, { ambiente, contaId }) =>
  chaveDaReceita(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
