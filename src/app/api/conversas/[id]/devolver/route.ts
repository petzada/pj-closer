// POST /api/conversas/:id/devolver: devolve a conversa ao bot e avisa o motor pela fila.
import { rota, type ContextoComId } from '../../rota'
import { devolverAoBot } from '../../servico'

export const POST = rota<ContextoComId>(async (deps, _requisicao, { params }) =>
  devolverAoBot(deps, (await params).id),
)
