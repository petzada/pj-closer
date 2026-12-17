import { comAssinante } from '@/lib/sessao'
import { removerEmpresa } from '../../../tratadores'

type Rota = { params: Promise<{ id: string; leadId: string }> }

export const DELETE = comAssinante<Rota>(async (_requisicao, { contaId, ambiente }, { params }) => {
  const { id, leadId } = await params
  return removerEmpresa({ d1: ambiente.DB, contaId }, id, leadId)
})
