// POST /api/conversas/:id/lida: zera as mensagens não lidas (ao abrir a conversa).
import { rotaDeLeitura, type ContextoComId } from '../../rota'
import { marcarComoLida } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, _requisicao, { params }) =>
  marcarComoLida(deps, (await params).id),
)
