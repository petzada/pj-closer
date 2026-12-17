// POST /api/conversas/:id/mensagens { texto }: o usuário responde; o bot se cala nesta conversa.
import { corpoDoPedido, rotaDeLeitura, type ContextoComId } from '../../rota'
import { enviarMensagem } from '../../servico'

export const POST = rotaDeLeitura<ContextoComId>(async (deps, requisicao, { params }) =>
  enviarMensagem(deps, (await params).id, await corpoDoPedido(requisicao)),
)
