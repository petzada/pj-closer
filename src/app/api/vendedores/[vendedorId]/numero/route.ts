// GET /api/vendedores/<id>/numero: o número do vendedor (conexão, rampa e pausa).
import { comPagante } from '@/lib/sessao'
import { obterSituacao } from '../../../numero/_lib/tratadores'
import { doVendedor } from '../../_lib/rota'

export const GET = doVendedor(comPagante, (requisicao, deps) => obterSituacao(requisicao, deps))
