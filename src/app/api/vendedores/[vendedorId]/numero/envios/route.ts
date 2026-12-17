// POST /api/vendedores/<id>/numero/envios: pausa manual dos envios do vendedor e a volta dela.
import { comPagante } from '@/lib/sessao'
import { pausarOuRetomarEnvios } from '../../../../numero/_lib/tratadores'
import { doVendedor } from '../../../_lib/rota'

export const POST = doVendedor(comPagante, (requisicao, deps) =>
  pausarOuRetomarEnvios(requisicao, deps),
)
