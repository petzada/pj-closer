import { comAssinante } from '@/lib/sessao'
import { reordenar } from '../tratadores'

export const PUT = comAssinante((requisicao, { contaId, ambiente }) =>
  reordenar(requisicao, { d1: ambiente.DB, contaId }),
)
