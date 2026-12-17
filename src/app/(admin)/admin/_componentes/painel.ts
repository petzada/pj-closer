import 'server-only'
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import { repositorioDeAcoesAdministrativas } from '@shared/db/repos/admin/acoes'
import { repositorioAdmin } from '@shared/db/repos/admin/admin'

/**
 * O repositório do painel e o instante do pedido. As páginas leem o relógio por aqui (uma vez por
 * pedido), e não dentro do componente.
 */
export function painel(d1: D1Database) {
  return { repo: repositorioAdmin(d1), agora: Date.now() }
}

/** Histórico de auditoria das ações do painel. `fundador` é a conta da sessão. */
export function historico(d1: D1Database, fundador: IdConta) {
  return repositorioDeAcoesAdministrativas(d1, fundador)
}
