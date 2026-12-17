// GET /api/assinatura/vagas: se a vaga já é da conta e qual preço vale para ela (o único, ou com oferta).
import { comConta } from '@/lib/sessao'
import { dependenciasDaAssinatura, vagasDaAssinatura } from '../_lib/tratadores'

export const GET = comConta((_requisicao, sessao) =>
  vagasDaAssinatura(dependenciasDaAssinatura(sessao)),
)
