// POST /api/admin/suporte/<id>/leitura, com `{ lida }`: marca como lida ou volta a não lida. Só o
// fundador.
import { comFundador } from '@/lib/sessao'
import { corpoDoPedido, dependencias, responder, type Rota } from '../../rota'
import { marcarLeitura } from '../../servico'

export const POST = comFundador<Rota>(async (requisicao, sessao, { params }) => {
  const { id } = await params
  const corpo = await corpoDoPedido(requisicao)
  return responder(() => marcarLeitura(dependencias(sessao), id, corpo))
})
