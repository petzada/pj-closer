// GET e POST /api/pagamento/cartao/troca: quem tem a assinatura ativa no cartão troca o cartão,
// com a cobrança de validação de R$ 1,00 cuja devolução é pedida na hora (decisões, seção 20). O GET
// dá a última troca das últimas 24 horas (o recado em Conta › Assinatura). Exige login.
// Ver `../tratadores.ts`.
import { apiDoAmbiente } from '@shared/pagamento/abacatepay'
import { comConta } from '@/lib/sessao'
import { trocarCartao, ultimaTroca } from '../tratadores'

export const GET = comConta((_requisicao, { ambiente, contaId }) =>
  ultimaTroca({ d1: ambiente.DB, contaId, agora: Date.now() }),
)

export const POST = comConta((requisicao, { ambiente, contaId, usuario }) =>
  trocarCartao(requisicao, {
    d1: ambiente.DB,
    contaId,
    usuario: { nome: usuario.nome, email: usuario.email },
    agora: Date.now(),
    api: () => apiDoAmbiente(ambiente),
  }),
)
