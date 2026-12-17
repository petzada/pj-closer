// PUT /api/agente/temas: os temas proibidos do agente (RF28). Só o gestor.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoAgente } from '../_lib/dependencias'
import { salvarTemas } from '../_lib/servico'

export const PUT = comGestor(async (requisicao, sessao) =>
  salvarTemas(requisicao, await dependenciasDoAgente(requisicao, sessao)),
)
