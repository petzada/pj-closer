// PUT /api/agente/perguntas: as perguntas de qualificação do agente (RF27). Só o gestor.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoAgente } from '../_lib/dependencias'
import { salvarPerguntas } from '../_lib/servico'

export const PUT = comGestor(async (requisicao, sessao) =>
  salvarPerguntas(requisicao, await dependenciasDoAgente(requisicao, sessao)),
)
