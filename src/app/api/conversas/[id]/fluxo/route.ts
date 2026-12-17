// POST /api/conversas/:id/fluxo: põe no fluxo a conversa de quem o bot não abordou. Ela entra no
// estágio "respondeu", com o usuário falando; o bot só responde se a conversa for devolvida a ele.
import { rota, type ContextoComId } from '../../rota'
import { colocarNoFluxo } from '../../servico'

export const POST = rota<ContextoComId>(async (deps, _requisicao, { params }) =>
  colocarNoFluxo(deps, (await params).id),
)
