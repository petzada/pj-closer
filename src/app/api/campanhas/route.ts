import { comAssinante } from '@/lib/sessao'
import { criar, listar } from './tratadores'

export const GET = comAssinante((requisicao, { contaId, ambiente }) =>
  listar({ d1: ambiente.DB, contaId }, requisicao),
)

export const POST = comAssinante((requisicao, { contaId, ambiente }) =>
  criar(requisicao, { d1: ambiente.DB, contaId }),
)
