import { comAssinante } from '@/lib/sessao'
import { importar, situacao } from './tratadores'

export const GET = comAssinante((_requisicao, { contaId, ambiente }) =>
  situacao({ d1: ambiente.DB, contaId }),
)

export const POST = comAssinante((requisicao, { contaId, ambiente }) =>
  importar(requisicao, { d1: ambiente.DB, contaId }),
)
