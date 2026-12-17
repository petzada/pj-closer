import { comAssinante } from '@/lib/sessao'
import { adicionarEmpresas, listarEmpresas } from '../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const GET = comAssinante<Rota>(async (_requisicao, { contaId, ambiente }, { params }) =>
  listarEmpresas({ d1: ambiente.DB, contaId }, (await params).id),
)

export const POST = comAssinante<Rota>(async (requisicao, { contaId, ambiente }, { params }) =>
  adicionarEmpresas(requisicao, { d1: ambiente.DB, contaId }, (await params).id),
)
