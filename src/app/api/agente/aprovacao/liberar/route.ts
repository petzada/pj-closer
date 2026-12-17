// POST /api/agente/aprovacao/liberar: libera o agente antes das 20 (RF29). Só o gestor.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoAgente } from '../../_lib/dependencias'
import { liberarAgente } from '../../_lib/servico'

export const POST = comGestor(async (requisicao, sessao) =>
  liberarAgente(await dependenciasDoAgente(requisicao, sessao)),
)
