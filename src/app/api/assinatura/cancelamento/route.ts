// POST /api/assinatura/cancelamento: o usuário cancela a própria assinatura.
import { comConta } from '@/lib/sessao'
import { cancelarAssinatura, dependenciasDaAssinatura } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  cancelarAssinatura(requisicao, dependenciasDaAssinatura(sessao)),
)
