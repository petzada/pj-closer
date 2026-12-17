// POST /api/vendedores/<id>/oferta/aceite: aceite da responsabilidade pela oferta do vendedor.
import { comContaPronta } from '@/lib/sessao'
import { doVendedor } from '../../../_lib/rota'
import { aceitarOferta } from '../../../_lib/tratadores'

export const POST = doVendedor(comContaPronta, (_requisicao, deps, vendedor) =>
  aceitarOferta(deps, vendedor),
)
