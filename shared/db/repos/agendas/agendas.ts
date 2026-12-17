// Agendas conectadas dos responsáveis (RF6, RF32). Base da M0.3; o E6 (agenda) completa com o
// OAuth e os horários livres. O token chega aqui já cifrado e nunca vai para log. Fala com o banco
// só por `daConta`; a visão do responsável vê só a agenda dele (RF2).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, isNull, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdUsuarioDaConta, ProvedorDeAgenda } from '../../contratos-da-fase-a'
import { daConta, type Linha } from '../../dono'
import { agendasConectadas, usuariosDaConta } from '../../esquema'

export type AgendaConectada = Linha<typeof agendasConectadas>

export type VisaoDasAgendas = { gestor: true } | { responsavelId: IdUsuarioDaConta }

export interface NovaAgenda {
  responsavelId: IdUsuarioDaConta
  provedor: ProvedorDeAgenda
  email: string | null
  calendarioId: string | null
  tokenCifrado: string
  escopos: string | null
}

export function repositorioDeAgendas(d1: D1Database, contaId: IdConta, visao: VisaoDasAgendas) {
  const escopo = daConta(d1, contaId)

  function daVisao(onde: SQL): SQL {
    if ('gestor' in visao) return onde
    return and(eq(agendasConectadas.responsavelId, visao.responsavelId), onde) as SQL
  }

  return {
    /** Agendas vivas (não removidas) na visão. */
    async listar(): Promise<AgendaConectada[]> {
      return escopo.selecionar(agendasConectadas, daVisao(isNull(agendasConectadas.removidaEm)))
    },

    /** A agenda viva de um responsável, se houver. */
    async doResponsavel(responsavelId: IdUsuarioDaConta): Promise<AgendaConectada | null> {
      return escopo.primeiro(
        agendasConectadas,
        daVisao(
          and(
            eq(agendasConectadas.responsavelId, responsavelId),
            isNull(agendasConectadas.removidaEm),
          ) as SQL,
        ),
      )
    },

    /**
     * Conecta a agenda. Na visão do responsável, só a dele. Uma agenda viva por responsável e
     * provedor: a antiga sai (removida) no mesmo lote.
     */
    async conectar(nova: NovaAgenda, agora: Instante): Promise<AgendaConectada> {
      if (!('gestor' in visao) && nova.responsavelId !== visao.responsavelId) {
        throw new Error('O responsável só conecta a própria agenda.')
      }
      // O responsável precisa ser desta conta (a chave estrangeira não sabe de conta).
      if (!(await escopo.primeiro(usuariosDaConta, eq(usuariosDaConta.id, nova.responsavelId)))) {
        throw new Error('Responsável fora da conta.')
      }
      const id = crypto.randomUUID()
      await escopo.lote([
        escopo.atualizar(
          agendasConectadas,
          { estado: 'removida', removidaEm: agora, atualizadoEm: agora },
          and(
            eq(agendasConectadas.responsavelId, nova.responsavelId),
            eq(agendasConectadas.provedor, nova.provedor),
            isNull(agendasConectadas.removidaEm),
          ),
        ),
        escopo.inserir(agendasConectadas, {
          ...nova,
          id,
          estado: 'conectada',
          conectadaEm: agora,
          criadoEm: agora,
          atualizadoEm: agora,
        }),
      ])
      return (await escopo.primeiro(agendasConectadas, eq(agendasConectadas.id, id)))!
    },

    /** Desconecta. `false` se a agenda não existe nesta visão. */
    async remover(id: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          agendasConectadas,
          { estado: 'removida', removidaEm: agora, atualizadoEm: agora },
          daVisao(and(eq(agendasConectadas.id, id), isNull(agendasConectadas.removidaEm)) as SQL),
        )
        .returning({ id: agendasConectadas.id })
      return linhas.length > 0
    },
  }
}
