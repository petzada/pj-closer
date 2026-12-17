// POST /api/adicionais/<id>/cancelar: cancela aquele vendedor adicional (segue até o fim do período).
import { comConta } from '@/lib/sessao'
import { dependencias, type Rota } from '../../_lib/dependencias'
import { cancelar } from '../../_lib/tratadores'

export const POST = comConta<Rota>(async (_requisicao, sessao, { params }) =>
  cancelar(dependencias(sessao), (await params).id),
)
