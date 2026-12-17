// PATCH /api/vendedores/<id>: troca o nome do vendedor (até 30 letras).
import { comContaPronta } from '@/lib/sessao'
import { doVendedor } from '../_lib/rota'
import { renomearVendedor } from '../_lib/tratadores'

export const PATCH = doVendedor(comContaPronta, renomearVendedor)
