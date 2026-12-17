// POST /api/conta/nao-soube-responder/<id>/ensinar: "Ensinar a resposta" (`{ resposta, pergunta? }`)
// cria a pergunta frequente e tira a pergunta da lista. A pergunta é procurada só no vendedor
// escolhido da conta da sessão.
import { comContaPronta } from '@/lib/sessao'
import { dependenciasDoVendedor } from '../../../../onboarding/_lib/dependencias'
import { ensinarResposta } from '../../../_lib/ensino'

type Contexto = { params: Promise<{ id: string }> }

export const POST = comContaPronta<Contexto>(async (requisicao, sessao, { params }) =>
  ensinarResposta(requisicao, await dependenciasDoVendedor(requisicao, sessao), (await params).id),
)
