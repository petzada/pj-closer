// Regras da roleta (RF39): uma por responsável, com filtro opcional por região e segmento. Base da
// M0.3; o E7.1 completa a escolha do próximo. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { asc, eq, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdUsuarioDaConta } from '../../contratos-da-fase-a'
import { daConta, type Linha } from '../../dono'
import { regrasDaRoleta, usuariosDaConta } from '../../esquema'

export type RegraDaRoleta = Linha<typeof regrasDaRoleta>

export interface FiltrosDaRoleta {
  ativa: boolean
  regioes: string[]
  segmentos: string[]
}

export function repositorioDaRoleta(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /** Do que recebeu há mais tempo (ou nunca) ao mais recente: a ordem do rodízio. */
    async listar(): Promise<RegraDaRoleta[]> {
      return escopo
        .selecionar(regrasDaRoleta)
        .orderBy(
          sql`${regrasDaRoleta.ultimoDesfechoEm} is not null`,
          asc(regrasDaRoleta.ultimoDesfechoEm),
        )
    },

    /** Cria ou troca os filtros do responsável. */
    async definir(
      responsavelId: IdUsuarioDaConta,
      filtros: FiltrosDaRoleta,
      agora: Instante,
    ): Promise<void> {
      // O responsável precisa ser desta conta (a chave estrangeira não sabe de conta).
      if (!(await escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, responsavelId)))) {
        throw new Error('Responsável fora da conta.')
      }
      await escopo
        .inserir(regrasDaRoleta, {
          id: crypto.randomUUID(),
          responsavelId,
          ...filtros,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoUpdate({
          target: regrasDaRoleta.responsavelId,
          set: { ...filtros, atualizadoEm: agora },
          setWhere: eq(regrasDaRoleta.contaId, contaId),
        })
    },

    /** O responsável recebeu um desfecho: vai para o fim do rodízio. */
    async registrarDesfecho(responsavelId: IdUsuarioDaConta, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          regrasDaRoleta,
          { ultimoDesfechoEm: agora, atualizadoEm: agora },
          eq(regrasDaRoleta.responsavelId, responsavelId),
        )
        .returning({ id: regrasDaRoleta.id })
      return linhas.length > 0
    },
  }
}
