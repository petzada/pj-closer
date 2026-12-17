// POST /api/admin/suporte/<id>/abrir, com `{ marcarLida? }`: a conversa inteira; abrir marca como
// lida. Só o fundador.
import { comFundador } from '@/lib/sessao'
import { corpoDoPedido, dependencias, responder, type Rota } from '../../rota'
import { abrirConversa } from '../../servico'

export const POST = comFundador<Rota>(async (requisicao, sessao, { params }) => {
  const { id } = await params
  const corpo = await corpoDoPedido(requisicao)
  return responder(() => abrirConversa(dependencias(sessao), id, corpo))
})
