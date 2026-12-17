// POST e DELETE /api/assinatura/descida: marcar e desfazer a descida do Completo para o Essencial
// (decisões, seção 20). Exige login. Ver `./tratador.ts`.
import { comConta } from '@/lib/sessao'
import { desfazerDescida, pedirDescida } from './tratador'

export const POST = comConta((_requisicao, { ambiente, contaId }) =>
  pedirDescida({ d1: ambiente.DB, contaId, agora: Date.now() }),
)

export const DELETE = comConta((_requisicao, { ambiente, contaId }) =>
  desfazerDescida({ d1: ambiente.DB, contaId, agora: Date.now() }),
)
