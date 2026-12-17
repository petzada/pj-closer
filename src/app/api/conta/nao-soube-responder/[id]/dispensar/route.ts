// POST /api/conta/nao-soube-responder/<id>/dispensar: tira a pergunta da lista sem ensinar. A
// pergunta é procurada só no vendedor escolhido da conta da sessão.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../../../onboarding/_lib/dependencias'
import { dispensarPergunta } from '../../../_lib/ensino'

type Contexto = { params: Promise<{ id: string }> }

export const POST = comContaPronta<Contexto>(async (requisicao, sessao, { params }) =>
  dispensarPergunta(await dependenciasDoVendedor(requisicao, sessao), (await params).id),
)
