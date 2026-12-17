// POST /api/conversas/:id/fechado { valorCentavos? }: venda fechada, com valor opcional. Vale também
// nos 3 dias depois do vencimento da assinatura.
import { corpoDoPedido, rotaDeLeitura, type ContextoComId } from '../../rota'
import { marcarFechado } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, requisicao, { params }) =>
  marcarFechado(deps, (await params).id, await corpoDoPedido(requisicao)),
)
