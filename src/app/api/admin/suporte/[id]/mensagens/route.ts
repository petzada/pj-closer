// POST /api/admin/suporte/<id>/mensagens, com `{ texto }`: o fundador escreve ao cliente e assume a
// conversa (o atendente de IA pausa). A conta é a dona da conversa, lida no servidor. Só o fundador.
import { comFundador } from '@/lib/sessao'
import { corpoDoPedido, dependencias, responder, type Rota } from '../../rota'
import { mandarMensagem } from '../../servico'

export const POST = comFundador<Rota>(async (requisicao, sessao, { params }) => {
  const { id } = await params
  const corpo = await corpoDoPedido(requisicao)
  return responder(() => mandarMensagem(dependencias(sessao), id, corpo))
})
