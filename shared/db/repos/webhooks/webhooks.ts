// Webhooks da conta e a fila de entregas (RF48). Base da M0.3; o E8.4 completa a assinatura e as
// novas tentativas. O segredo chega aqui já cifrado. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, lte, or, isNull } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { EventoDoWebhook } from '../../../contratos/webhook'
import { daConta, type Linha } from '../../dono'
import { entregasDeWebhook, webhooks } from '../../esquema'

export type Webhook = Linha<typeof webhooks>
export type EntregaDeWebhook = Linha<typeof entregasDeWebhook>

export function repositorioDeWebhooks(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    async listar(): Promise<Webhook[]> {
      return escopo.selecionar(webhooks).orderBy(asc(webhooks.criadoEm))
    },

    async cadastrar(
      novo: { url: string; segredoCifrado: string; eventos: EventoDoWebhook[] },
      agora: Instante,
    ): Promise<Webhook> {
      const [linha] = await escopo
        .inserir(webhooks, {
          ...novo,
          id: crypto.randomUUID(),
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .returning()
      return linha
    },

    async remover(id: string): Promise<boolean> {
      const linhas = await escopo
        .apagar(webhooks, eq(webhooks.id, id))
        .returning({ id: webhooks.id })
      return linhas.length > 0
    },

    /**
     * Põe o evento na fila de cada webhook ativo que o assina. A chave do evento é única por
     * webhook: repetir o evento não duplica a entrega. Devolve quantas entraram.
     */
    async enfileirar(
      evento: EventoDoWebhook,
      chave: string,
      corpo: unknown,
      agora: Instante,
    ): Promise<number> {
      const ativos = (await escopo.selecionar(webhooks, eq(webhooks.ativo, true))).filter((w) =>
        w.eventos.includes(evento),
      )
      let entraram = 0
      for (const webhook of ativos) {
        const linhas = await escopo
          .inserir(entregasDeWebhook, {
            id: crypto.randomUUID(),
            webhookId: webhook.id,
            evento,
            chave,
            corpo,
            proximaTentativaEm: agora,
            criadoEm: agora,
            atualizadoEm: agora,
          })
          .onConflictDoNothing()
          .returning()
        entraram += linhas.length
      }
      return entraram
    },

    /** Entregas pendentes da conta com a vez vencida ("não antes de"). */
    async entregasVencidas(agora: Instante): Promise<EntregaDeWebhook[]> {
      return escopo
        .selecionar(
          entregasDeWebhook,
          and(
            eq(entregasDeWebhook.estado, 'pendente'),
            or(
              isNull(entregasDeWebhook.proximaTentativaEm),
              lte(entregasDeWebhook.proximaTentativaEm, agora),
            ),
          ),
        )
        .orderBy(asc(entregasDeWebhook.criadoEm))
    },
  }
}
