// PUT /api/vendedores/<id>/estilos: os estilos de abordagem do vendedor.
import { comContaPronta } from '@/lib/sessao'
import { salvarEstilos } from '../../../conta/_lib/tratadores'
import { doVendedor } from '../../_lib/rota'

export const PUT = doVendedor(comContaPronta, (requisicao, deps) => salvarEstilos(requisicao, deps))
