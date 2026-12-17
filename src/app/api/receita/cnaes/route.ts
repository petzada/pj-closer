// Lista de atividades (CNAE) para a escolha manual.
import { comConta } from '@/lib/sessao'
import { listarCnaes } from '../tratadores'

export const GET = comConta((requisicao, { contaId, ambiente }) =>
  listarCnaes(requisicao, { d1: ambiente.DB, receita: ambiente.RECEITA, contaId }),
)
