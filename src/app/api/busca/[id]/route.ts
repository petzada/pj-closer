import { comAssinante } from '@/lib/sessao'
import { reabrir } from '../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const GET = comAssinante<Rota>(async (_requisicao, { contaId, ambiente }, { params }) =>
  reabrir({ d1: ambiente.DB, contaId }, (await params).id),
)
