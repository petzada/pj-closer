// POST /api/adicionais/<id>/pix: paga o vendedor vencido pelo Pix Automático. Ver
// `../../_lib/tratadores.ts`.
import { comConta } from '@/lib/sessao'
import { dependencias, type Rota } from '../../_lib/dependencias'
import { pagarNoPixPelaTela } from '../../_lib/tratadores'

export const POST = comConta<Rota>(async (requisicao, sessao, { params }) =>
  pagarNoPixPelaTela(requisicao, dependencias(sessao), (await params).id),
)
