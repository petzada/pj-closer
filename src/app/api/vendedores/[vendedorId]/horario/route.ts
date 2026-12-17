// PUT /api/vendedores/<id>/horario: a janela de envio do vendedor.
import { comContaPronta } from '@/lib/sessao'
import { doVendedor } from '../../_lib/rota'
import { salvarHorario } from '../../_lib/tratadores'

export const PUT = doVendedor(comContaPronta, salvarHorario)
