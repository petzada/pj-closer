// POST /api/adicionais/<id>/cartao: paga pela tela, no cartão, a cobrança recusada ou o vencido.
// Ver `../../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependencias, type Rota } from '../../_lib/dependencias'
import { pagarNoCartaoPelaTela } from '../../_lib/tratadores'

export const POST = comConta<Rota>(async (requisicao, sessao, { params }) =>
  pagarNoCartaoPelaTela(requisicao, dependencias(sessao), (await params).id),
)
