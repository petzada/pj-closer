// POST /api/vendedores/<id>/ativar: fim da criação do vendedor adicional (`criando` → `ativo`).
import { comContaPronta } from '@/lib/sessao'
import { doVendedor } from '../../_lib/rota'
import { ativarVendedor } from '../../_lib/tratadores'

export const POST = doVendedor(comContaPronta, (_requisicao, deps, vendedor) =>
  ativarVendedor(deps, vendedor),
)
