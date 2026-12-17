// GET e POST /api/pagamento/cartao/renovacao: quem está com a renovação recusada no cartão paga
// agora, no cartão guardado ou em outro (#547). Exige login. Ver `../tratadores.ts`.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { comConta } from '@/lib/sessao'
import { pagarRenovacao, renovacao } from '../tratadores'

export const GET = comConta((_requisicao, { ambiente, contaId }) =>
  renovacao({ d1: ambiente.DB, contaId, agora: Date.now() }),
)

export const POST = comConta((requisicao, { ambiente, contaId, usuario }) =>
  pagarRenovacao(requisicao, {
    d1: ambiente.DB,
    contaId,
    usuario: { nome: usuario.nome, email: usuario.email },
    agora: Date.now(),
    api: () => apiDoAmbiente(ambiente),
  }),
)
