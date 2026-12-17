// GET /api/adicionais/<id>: situação da compra, para a tela que espera o pagamento.
import { comConta } from '@/lib/sessao'
import { dependencias, type Rota } from '../_lib/dependencias'
import { situacaoDaCompraNaTela } from '../_lib/tratadores'

export const GET = comConta<Rota>(async (_requisicao, sessao, { params }) =>
  situacaoDaCompraNaTela(dependencias(sessao), (await params).id),
)
