// POST /api/admin/suporte/<id>/devolver: o atendente de IA volta a responder nesta conversa. Só o
// fundador.
import { comFundador } from '@/lib/sessao'
import { dependencias, responder, type Rota } from '../../rota'
import { devolverAoAssistente } from '../../servico'

export const POST = comFundador<Rota>(async (_requisicao, sessao, { params }) => {
  const { id } = await params
  return responder(() => devolverAoAssistente(dependencias(sessao), id))
})
