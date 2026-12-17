// POST /api/conversas/:id/anotacoes: salva as anotações do usuário sobre a empresa (`{ texto }`;
// vazio apaga). O bot lê e respeita essas anotações ao responder. Vale também nos 3 dias depois do
// vencimento da assinatura.
import { corpoDoPedido, rotaDeLeitura, type ContextoComId } from '../../rota'
import { salvarAnotacoes } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, requisicao, { params }) =>
  salvarAnotacoes(deps, (await params).id, await corpoDoPedido(requisicao)),
)
