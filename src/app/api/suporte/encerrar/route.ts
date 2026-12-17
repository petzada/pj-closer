// POST /api/suporte/encerrar: o cliente encerra o chat ou pede uma pessoa.
// Corpo: `{ motivo: 'cliente' | 'pediu_humano' }`.
import { rotaDoSuporte } from '../rota'
import { encerrarSuporte } from '../servico'

export const POST = rotaDoSuporte(encerrarSuporte)
