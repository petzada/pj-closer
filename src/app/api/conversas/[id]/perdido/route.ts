// POST /api/conversas/:id/perdido: marca a empresa como perdida e encerra a conversa. Vale também
// nos 3 dias depois do vencimento da assinatura.
import { rotaDeLeitura, type ContextoComId } from '../../rota'
import { marcarPerdido } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, _requisicao, { params }) =>
  marcarPerdido(deps, (await params).id),
)
