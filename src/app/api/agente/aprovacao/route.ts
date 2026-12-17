// GET /api/agente/aprovacao: a aprovação das 20 primeiras do agente (RF29) e as pendentes. Só o
// gestor.
import { comGestor } from '@/lib/sessao'
import { dependenciasDoAgente } from '../_lib/dependencias'
import { lerAprovacao } from '../_lib/servico'

export const GET = comGestor(async (requisicao, sessao) =>
  lerAprovacao(await dependenciasDoAgente(requisicao, sessao)),
)
