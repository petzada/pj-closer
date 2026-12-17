// POST /api/suporte/mensagens: o cliente escreve no chat. Corpo: `{ texto, pagina }`.
import { rotaDoSuporte } from '../rota'
import { enviarAoSuporte } from '../servico'

export const POST = rotaDoSuporte(enviarAoSuporte)
