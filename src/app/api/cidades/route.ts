// Autocompletar de cidade das duas buscas. Não depende da chave `receita_ligada`.
import { comConta } from '@/lib/sessao'
import { listarCidades } from './tratadores'

export const GET = comConta((requisicao, { ambiente }) =>
  listarCidades(requisicao, { receita: ambiente.RECEITA }),
)
