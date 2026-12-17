// Entradas inbound (RF23): quem chama o WhatsApp da empresa sem ter sido abordado. Base da M0.3; o
// E5.6 completa o atendimento em até 30 segundos. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, isNull } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { CanalDeInbound } from '../../../contratos/conversa'
import { daConta, type Linha } from '../../dono'
import { entradasInbound } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type EntradaInbound = Linha<typeof entradasInbound>

export interface NovaEntrada {
  vendedorId: IdVendedor
  canal: CanalDeInbound
  conversaId: string | null
  leadId: string | null
  telefone: string | null
  recebidaEm: Instante
}

export function repositorioDeInbound(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    async registrar(nova: NovaEntrada, agora: Instante): Promise<EntradaInbound> {
      await exigirDaConta(escopo, {
        vendedorId: nova.vendedorId,
        conversaId: nova.conversaId,
        leadId: nova.leadId,
      })
      const [linha] = await escopo
        .inserir(entradasInbound, { ...nova, id: crypto.randomUUID(), criadoEm: agora })
        .returning()
      return linha
    },

    /** Marca a entrada respondida (uma vez só: a primeira resposta mede o tempo). */
    async marcarRespondida(id: string, agora: Instante): Promise<boolean> {
      const linhas = await escopo
        .atualizar(
          entradasInbound,
          { estado: 'respondida', respondidaEm: agora },
          and(eq(entradasInbound.id, id), isNull(entradasInbound.respondidaEm)),
        )
        .returning({ id: entradasInbound.id })
      return linhas.length > 0
    },

    /** As mais recentes primeiro. */
    async listar(limite = 50): Promise<EntradaInbound[]> {
      return escopo
        .selecionar(entradasInbound)
        .orderBy(desc(entradasInbound.recebidaEm))
        .limit(limite)
    },
  }
}
