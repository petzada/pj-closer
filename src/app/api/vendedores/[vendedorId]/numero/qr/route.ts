// GET /api/vendedores/<id>/numero/qr: o QR code da vez para conectar o número do vendedor.
import { comPagante } from '@/lib/sessao'
import { obterQr } from '../../../../numero/_lib/tratadores'
import { doVendedor } from '../../../_lib/rota'

export const GET = doVendedor(comPagante, (requisicao, deps) => obterQr(requisicao, deps))
