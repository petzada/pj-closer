// POST /api/admin/suporte/<id>/encerrar: o fundador encerra a conversa (`fundador_encerrou`). Só o
// fundador.
import { comFundador } from '@/lib/sessao'
import { dependencias, responder, type Rota } from '../../rota'
import { encerrarConversa } from '../../servico'

export const POST = comFundador<Rota>(async (_requisicao, sessao, { params }) => {
  const { id } = await params
  return responder(() => encerrarConversa(dependencias(sessao), id))
})
