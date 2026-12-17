// GET /api/admin/contas/<id>/ficha-de-suporte: a ficha da conta que o atendente de IA do suporte
// recebe, para o painel de suporte ("Ver a ficha da conta"). Só o fundador; a conta vem da URL.
import { comFundador } from '@/lib/sessao'
import { dependencias, responder, type Rota } from '../../../suporte/rota'
import { fichaNoPainel } from '../../../suporte/servico'

export const GET = comFundador<Rota>(async (_requisicao, sessao, { params }) => {
  const { id } = await params
  return responder(() => fichaNoPainel(dependencias(sessao), id))
})
