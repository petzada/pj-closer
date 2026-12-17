// GET /api/suporte: a conversa de suporte da conta (a aberta, ou a última se ainda pede avaliação).
import { rotaDoSuporte } from './rota'
import { lerSuporte } from './servico'

export const GET = rotaDoSuporte((deps) => lerSuporte(deps))
