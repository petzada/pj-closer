// GET /api/admin/suporte: as conversas do suporte ao vivo para o painel (abertas e encerradas dos
// últimos 7 dias) e quantas não lidas. Só o fundador; para as demais contas a rota não existe.
import { comFundador } from '@/lib/sessao'
import { dependencias, responder } from './rota'
import { listarSuporte } from './servico'

export const GET = comFundador(async (_requisicao, sessao) =>
  responder(() => listarSuporte(dependencias(sessao))),
)
