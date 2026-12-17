// POST /api/agente/aprovacao/<id>: aprovar, editar ou descartar a resposta (RF29). Só o gestor.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoAgente } from '../../_lib/dependencias'
import { decidirAprovacao, idDaRota } from '../../_lib/servico'

type Rota = { params: Promise<{ aprovacaoId: string }> }

export const POST = comGestor<Rota>(async (requisicao, sessao, { params }) =>
  decidirAprovacao(
    requisicao,
    await dependenciasDoAgente(requisicao, sessao),
    idDaRota((await params).aprovacaoId),
  ),
)
