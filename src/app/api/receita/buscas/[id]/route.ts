// "Ver empresas" de uma busca anterior da Receita (só as que continuam livres).
import { comAssinante } from '@/lib/sessao'
import { empresasDaBusca } from '../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const GET = comAssinante<Rota>(async (_requisicao, { contaId, ambiente }, { params }) =>
  empresasDaBusca({ d1: ambiente.DB, receita: ambiente.RECEITA, contaId }, (await params).id),
)
