// POST /api/vendedores/<id>/oferta/redigir: a IA escreve o texto do perfil do vendedor (não grava).
import { comContaPronta } from '@/lib/sessao'
import { redigirOferta } from '../../../../conta/_lib/tratadores'
import { doVendedor } from '../../../_lib/rota'

export const POST = doVendedor(comContaPronta, (requisicao, deps) =>
  redigirOferta(requisicao, deps),
)
