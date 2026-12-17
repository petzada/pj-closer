// POST /api/admin/apagamento: pedido de apagamento de uma empresa abordada. Apaga a empresa em
// todas as contas, bloqueia os telefones, suprime o CNPJ e grava a auditoria. O que sai é mostrado
// antes pela página (/admin/apagamento). Só o fundador; para qualquer outra conta a rota não existe.
import { comFundador } from '@/lib/sessao'
import { apagarEmpresa } from '../tratadores'

export const POST = comFundador((requisicao, { ambiente, contaId }) =>
  apagarEmpresa(requisicao, {
    d1: ambiente.DB,
    receita: ambiente.RECEITA,
    agora: Date.now(),
    autor: contaId,
  }),
)
