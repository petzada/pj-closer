// Conversa mínima para testes que precisam de uma (fila de aprovação, inbound, desfechos).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../contratos/conta'
import { vendedorPrincipalDa } from '../../contratos/vendedor'
import { daConta } from '../dono'
import { conversas } from '../esquema'

/** Cria uma conversa do agente principal da conta e devolve o id. */
export async function criarConversaDeTeste(d1: D1Database, contaId: IdConta): Promise<string> {
  const id = crypto.randomUUID()
  await daConta(d1, contaId).inserir(conversas, {
    id,
    vendedorId: vendedorPrincipalDa(contaId),
    telefone: `55119${Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0')}`,
    criadoEm: 1,
    atualizadoEm: 1,
  })
  return id
}
