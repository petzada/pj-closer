// POST /api/vendedores/<id>/numero/ritmo: o ritmo de envio escolhido para o vendedor.
import { comPagante } from '@/lib/sessao'
import { definirRitmoDeEnvio } from '../../../../numero/_lib/tratadores'
import { doVendedor } from '../../../_lib/rota'

export const POST = doVendedor(comPagante, (requisicao, deps) =>
  definirRitmoDeEnvio(requisicao, deps),
)
