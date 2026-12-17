// GET /api/assinatura: situação da assinatura da conta, pronta para a tela. A tela de pagamento
// consulta esta rota para saber se o pagamento já foi confirmado.
import { comConta } from '@/lib/sessao'
import { dependenciasDaAssinatura, resumoDaAssinatura } from './_lib/tratadores'

export const GET = comConta((_requisicao, sessao) =>
  resumoDaAssinatura(dependenciasDaAssinatura(sessao)),
)
