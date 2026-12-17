// POST /api/conversas/:id/assumir: o agente para nesta conversa (RF70) e o motor fica sabendo pela
// fila. Vale também nos 3 dias depois do vencimento, como responder.
import { rotaDeLeitura, type ContextoComId } from '../../rota'
import { assumirConversa } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, _requisicao, { params }) =>
  assumirConversa(deps, (await params).id),
)
