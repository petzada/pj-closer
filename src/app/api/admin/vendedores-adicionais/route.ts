// POST /api/admin/vendedores-adicionais: chave de lançamento do vendedor adicional (`desligado`,
// `cartao` ou `cartao_e_pix`, decisões, seção 16), mudada sem deploy e com auditoria. Só o fundador;
// para qualquer outra conta a rota não existe (404).
import { comFundador } from '@/lib/sessao'
import { chaveDosVendedores } from '../tratadores'

export const POST = comFundador(async (requisicao, { ambiente, contaId }) =>
  chaveDosVendedores(requisicao, { d1: ambiente.DB, agora: Date.now(), autor: contaId }),
)
