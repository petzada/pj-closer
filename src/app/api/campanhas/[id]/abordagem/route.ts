import { comAssinante } from '@/lib/sessao'
import { mudarAbordagem } from '../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const PUT = comAssinante<Rota>(async (requisicao, { contaId, ambiente }, { params }) =>
  mudarAbordagem(requisicao, { d1: ambiente.DB, contaId }, (await params).id),
)
