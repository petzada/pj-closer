// Contagens com teto por dia por conta (`uso_por_dia`): mensagens do "Testar meu vendedor" e
// prévias do "Ver mensagem" da fila (melhorias do feedback, tema 3, item 4, e tema 9, item 4). O dia
// é o de Brasília. Quem consome uma unidade chama `consumir` ANTES da chamada de IA: a soma e o teto
// ficam no mesmo `insert ... on conflict do update ... where`, sem corrida entre dois pedidos. Se a
// IA falhar, quem consumiu chama `devolver`: a unidade volta (nunca abaixo de zero).
//
// O custo de IA de cada pedido vai para `uso_por_mes` (`shared/db/repos/uso`), como qualquer outro.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gt, lt, sql } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { TETOS_DE_USO_POR_DIA, type ItemDeUsoPorDia } from '../../../contratos/uso'
import { diaEmBrasilia } from '../../../regras/brasilia'
import { daConta } from '../../dono'
import { usoPorDia } from '../../esquema'

export interface ConsumoDoDia {
  /** `false`: o teto do dia já tinha sido atingido e nada foi somado. */
  permitido: boolean
  /** Quanto ainda cabe hoje, depois deste consumo. */
  restantes: number
}

export function repositorioDeUsoPorDia(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  async function usados(item: ItemDeUsoPorDia, agora: Instante): Promise<number> {
    const [linha] = await escopo.selecionar(
      usoPorDia,
      and(eq(usoPorDia.dia, diaEmBrasilia(agora)), eq(usoPorDia.item, item)),
    )
    return linha?.quantidade ?? 0
  }

  return {
    /** Quanto a conta já usou do item no dia de Brasília de `agora`. */
    usados,

    /** Quanto ainda cabe hoje. */
    async restantes(item: ItemDeUsoPorDia, agora: Instante): Promise<number> {
      return Math.max(0, TETOS_DE_USO_POR_DIA[item] - (await usados(item, agora)))
    },

    /**
     * Soma uma unidade se ainda couber no teto do dia (`TETOS_DE_USO_POR_DIA`). Atômico: dois
     * pedidos juntos no último lugar não passam os dois.
     */
    async consumir(item: ItemDeUsoPorDia, agora: Instante): Promise<ConsumoDoDia> {
      const teto = TETOS_DE_USO_POR_DIA[item]
      const linhas = await escopo
        .inserir(usoPorDia, {
          id: crypto.randomUUID(),
          dia: diaEmBrasilia(agora),
          item,
          quantidade: 1,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoUpdate({
          target: [usoPorDia.contaId, usoPorDia.dia, usoPorDia.item],
          set: {
            quantidade: sql`${usoPorDia.quantidade} + 1` as unknown as number,
            atualizadoEm: agora,
          },
          setWhere: and(eq(usoPorDia.contaId, contaId), lt(usoPorDia.quantidade, teto)),
        })
        .returning()
      const [linha] = linhas
      if (!linha) return { permitido: false, restantes: 0 }
      return { permitido: true, restantes: Math.max(0, teto - linha.quantidade) }
    },

    /**
     * Devolve a unidade consumida num pedido que não entregou (a IA falhou). Atômico, nunca abaixo
     * de zero; o dia é o de `agora` (o mesmo do `consumir`, na mesma requisição). Devolve quanto
     * cabe hoje depois da devolução.
     */
    async devolver(item: ItemDeUsoPorDia, agora: Instante): Promise<number> {
      const teto = TETOS_DE_USO_POR_DIA[item]
      const [linha] = await escopo
        .atualizar(
          usoPorDia,
          {
            quantidade: sql`${usoPorDia.quantidade} - 1` as unknown as number,
            atualizadoEm: agora,
          },
          and(
            eq(usoPorDia.dia, diaEmBrasilia(agora)),
            eq(usoPorDia.item, item),
            gt(usoPorDia.quantidade, 0),
          ),
        )
        .returning({ quantidade: usoPorDia.quantidade })
      if (linha) return Math.max(0, teto - linha.quantidade)
      return Math.max(0, teto - (await usados(item, agora)))
    },
  }
}
