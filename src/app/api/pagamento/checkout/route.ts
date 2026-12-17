// GET e POST /api/pagamento/checkout: situação e início do pagamento do checkout da fase A (o
// último quadro do onboarding). Ver o contrato em `./_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { contextoDaRota } from './_lib/checkout-da-conta'
import { iniciar, situacao } from './_lib/tratadores'

export const GET = comConta(async (_requisicao, sessao) =>
  situacao(contextoDaRota(sessao.ambiente, sessao)),
)

export const POST = comConta(async (requisicao, sessao) =>
  iniciar(requisicao, contextoDaRota(sessao.ambiente, sessao)),
)
