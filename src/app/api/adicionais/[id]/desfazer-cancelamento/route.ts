// POST /api/adicionais/<id>/desfazer-cancelamento: desfaz o cancelamento no período pago (cartão).
import { comConta } from '@/lib/sessao'
import { dependencias, type Rota } from '../../_lib/dependencias'
import { desfazerCancelamento } from '../../_lib/tratadores'

export const POST = comConta<Rota>(async (_requisicao, sessao, { params }) =>
  desfazerCancelamento(dependencias(sessao), (await params).id),
)
