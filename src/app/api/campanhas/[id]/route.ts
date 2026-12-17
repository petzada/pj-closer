import { comAssinante } from '@/lib/sessao'
import { detalhar, mudarEstado } from '../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const GET = comAssinante<Rota>(async (_requisicao, { contaId, ambiente }, { params }) =>
  detalhar({ d1: ambiente.DB, contaId }, (await params).id),
)

export const PATCH = comAssinante<Rota>(async (requisicao, { contaId, ambiente }, { params }) =>
  mudarEstado(requisicao, { d1: ambiente.DB, contaId }, (await params).id),
)
