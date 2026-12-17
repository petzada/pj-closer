// POST /api/pagamento/checkout/cartao: cobra o cartão tokenizado no pagamento aberto do checkout
// da fase A. Ver o contrato em `../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { cartaoDoCheckoutDaConta } from '../_lib/checkout-da-conta'
import { pagarNoCartao } from '../_lib/tratadores'

export const POST = comConta(async (requisicao, sessao) =>
  pagarNoCartao(requisicao, (celular) => cartaoDoCheckoutDaConta(sessao.ambiente, sessao, celular)),
)
