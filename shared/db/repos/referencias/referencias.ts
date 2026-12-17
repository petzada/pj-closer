// Conferência de referências entre tabelas de cliente. A chave estrangeira do SQLite só sabe que o
// id existe, não de que conta ele é: sem esta conferência, a conta B gravaria uma linha apontando
// para o agente, a conversa ou a agenda da conta A. Todo repositório que grava um id de outra tabela
// de cliente confere aqui antes, pelo mesmo escopo `daConta`.
import { and, eq, ne } from 'drizzle-orm'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import type { EscopoDaConta } from '../../dono'
import {
  agendasConectadas,
  conversas,
  desfechos,
  leads,
  usuariosDaConta,
  vendedores,
} from '../../esquema'

/** Algum id informado não é desta conta (ou o usuário foi removido). */
export class ReferenciaForaDaConta extends Error {}

/** Ids a conferir. `null` e `undefined` são ignorados. */
export interface Referencias {
  vendedorId?: string | null
  leadId?: string | null
  conversaId?: string | null
  agendaId?: string | null
  desfechoId?: string | null
  /** Usuários da conta (responsável, quem decidiu, quem marcou): precisam estar não removidos. */
  usuarios?: (string | null | undefined)[]
}

/** Lança `ReferenciaForaDaConta` se algum id não for da conta do escopo. */
export async function exigirDaConta(escopo: EscopoDaConta, refs: Referencias): Promise<void> {
  const conferencias: [string, Promise<unknown>][] = []
  if (refs.vendedorId) {
    conferencias.push([
      'agente',
      escopo.primeiro(vendedores, eq(vendedores.id, refs.vendedorId as IdVendedor)),
    ])
  }
  if (refs.leadId) conferencias.push(['lead', escopo.primeiro(leads, eq(leads.id, refs.leadId))])
  if (refs.conversaId) {
    conferencias.push(['conversa', escopo.primeiro(conversas, eq(conversas.id, refs.conversaId))])
  }
  if (refs.agendaId) {
    conferencias.push([
      'agenda',
      escopo.primeiro(agendasConectadas, eq(agendasConectadas.id, refs.agendaId)),
    ])
  }
  if (refs.desfechoId) {
    conferencias.push(['desfecho', escopo.primeiro(desfechos, eq(desfechos.id, refs.desfechoId))])
  }
  for (const usuario of refs.usuarios ?? []) {
    if (!usuario) continue
    conferencias.push([
      'usuário',
      escopo.primeiro(
        usuariosDaConta,
        and(
          eq(usuariosDaConta.id, usuario as IdUsuarioDaConta),
          ne(usuariosDaConta.estado, 'removido'),
        ),
      ),
    ])
  }
  const resultados = await Promise.all(conferencias.map(([, consulta]) => consulta))
  const falta = conferencias.find((_, i) => !resultados[i])
  if (falta) throw new ReferenciaForaDaConta(`${falta[0]} fora da conta`)
}
