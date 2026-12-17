// POST /api/suporte/avaliacao: a avaliação do atendimento encerrado.
// Corpo: `{ conversaId, nota (1 a 5), resolvido?, comentario? }`.
import { rotaDoSuporte } from '../rota'
import { avaliarSuporte } from '../servico'

export const POST = rotaDoSuporte(avaliarSuporte)
