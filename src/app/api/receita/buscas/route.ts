// Entrada das empresas novas: a cota da Receita e as buscas anteriores.
import { comAssinante } from '@/lib/sessao'
import { listarBuscas } from '../tratadores'

export const GET = comAssinante((_requisicao, { contaId, ambiente }) =>
  listarBuscas({ d1: ambiente.DB, receita: ambiente.RECEITA, contaId }),
)
