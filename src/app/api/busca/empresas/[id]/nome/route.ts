// Edição do nome da empresa como se fala na conversa (tema 9, item 2). A conta sai da sessão.
import { comAssinante } from '@/lib/sessao'
import { editarNome } from '../../../tratadores'

type Rota = { params: Promise<{ id: string }> }

export const PATCH = comAssinante<Rota>(async (requisicao, { contaId, ambiente }, { params }) =>
  editarNome(requisicao, { d1: ambiente.DB, contaId }, (await params).id),
)
