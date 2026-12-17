// A cidade da última busca da conta, de qualquer fonte.
import { comConta } from '@/lib/sessao'
import { ultimaCidade } from '../tratadores'

export const GET = comConta((_requisicao, { contaId, ambiente }) =>
  ultimaCidade({ d1: ambiente.DB, receita: ambiente.RECEITA, contaId }),
)
