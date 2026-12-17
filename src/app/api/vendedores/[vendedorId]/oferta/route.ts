// PUT /api/vendedores/<id>/oferta: grava as respostas e o texto do perfil de oferta do vendedor.
import { comContaPronta } from '@/lib/sessao'
import { salvarOferta } from '../../../conta/_lib/tratadores'
import { doVendedor } from '../../_lib/rota'

export const PUT = doVendedor(comContaPronta, (requisicao, deps) => salvarOferta(requisicao, deps))
