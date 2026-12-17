// GET /api/assinatura/historico: pagamentos da conta, do mais recente ao mais antigo.
import { comConta } from '@/lib/sessao'
import { dependenciasDaAssinatura, historicoDaAssinatura } from '../_lib/tratadores'

export const GET = comConta((_requisicao, sessao) =>
  historicoDaAssinatura(dependenciasDaAssinatura(sessao)),
)
