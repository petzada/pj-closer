import { comAssinante } from '@/lib/sessao'
import { mudarReabastecimento } from '../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const PUT = comAssinante<Rota>(async (requisicao, { contaId, ambiente }, { params }) =>
  mudarReabastecimento(requisicao, { d1: ambiente.DB, contaId }, (await params).id),
)
