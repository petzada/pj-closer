// GET /api/funil: as mesmas conversas, agrupadas nas seis colunas do quadro, e a fila das campanhas.
import { rota } from '../conversas/rota'
import { montarQuadroDoFunil } from './quadro'

export const GET = rota((deps) => montarQuadroDoFunil(deps))
