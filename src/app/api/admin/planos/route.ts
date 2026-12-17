// POST /api/admin/planos, com `{ ligado: boolean, justificativa? }`: liga ou desliga os planos
// Essencial e Completo (`configuracoes.planos`, decisões, seção 20), sem deploy e com auditoria
// (`ligar_planos` / `desligar_planos`). Só o fundador; para qualquer outra conta a rota não existe
// (404). O autor da auditoria é a conta da sessão.
import { comFundador } from '@/lib/sessao'
import { chaveDosPlanosPeloPainel } from './tratador'

export const POST = comFundador(async (requisicao, { ambiente, contaId }) =>
  chaveDosPlanosPeloPainel(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
