// POST /api/vendedores/<id>/numero/conexao: cria a conexão do vendedor, reconecta ou troca o número.
import { comPagante } from '@/lib/sessao'
import { prepararConexao } from '../../../../numero/_lib/tratadores'
import { doVendedor } from '../../../_lib/rota'

export const POST = doVendedor(comPagante, (requisicao, deps) => prepararConexao(requisicao, deps))
