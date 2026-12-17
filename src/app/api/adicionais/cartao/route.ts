// POST /api/adicionais/cartao: compra de um vendedor adicional no cartão. Ver `../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependencias } from '../_lib/dependencias'
import { comprarNoCartao } from '../_lib/tratadores'

export const POST = comConta((requisicao, sessao) =>
  comprarNoCartao(requisicao, dependencias(sessao)),
)
