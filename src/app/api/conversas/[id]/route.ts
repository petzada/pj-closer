// GET /api/conversas/:id: a conversa aberta, com as mensagens e o resumo da passagem.
import { rotaDeLeitura, type ContextoComId } from '../rota'
import { abrirConversa } from '../servico'

export const GET = rotaDeLeitura<ContextoComId>(async (deps, _requisicao, { params }) =>
  abrirConversa(deps, (await params).id),
)
