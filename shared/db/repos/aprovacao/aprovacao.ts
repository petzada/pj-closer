// Fila de aprovação das 20 primeiras conversas de cada agente (RF29). Base da M0.3; o E5.3 completa
// os avisos de 15 em 15 minutos e a liberação. Fala com o banco só por `daConta`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, countDistinct, eq, inArray } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import type { IdUsuarioDaConta } from '../../../contratos/usuarios-da-conta'
import { daConta, type Linha } from '../../dono'
import { filaDeAprovacao } from '../../esquema'
import { exigirDaConta } from '../referencias/referencias'

export type RespostaEmAprovacao = Linha<typeof filaDeAprovacao>

/** O que o gestor decide: aprovar como está, aprovar editada, ou recusar. */
export type DecisaoDaAprovacao =
  { estado: 'aprovada' } | { estado: 'editada'; textoFinal: string } | { estado: 'recusada' }

export function repositorioDeAprovacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)

  return {
    /**
     * Põe a resposta do agente na fila. Uma pendente por conversa (índice único parcial): repetir
     * enquanto ela está pendente devolve a que existe, sem gravar outra.
     */
    async propor(
      vendedorId: IdVendedor,
      conversaId: string,
      textoProposto: string,
      agora: Instante,
    ): Promise<RespostaEmAprovacao> {
      await exigirDaConta(escopo, { vendedorId, conversaId })
      const [linha] = await escopo
        .inserir(filaDeAprovacao, {
          id: crypto.randomUUID(),
          vendedorId,
          conversaId,
          textoProposto,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .onConflictDoNothing()
        .returning()
      if (linha) return linha
      const pendente = await escopo.primeiro(
        filaDeAprovacao,
        and(eq(filaDeAprovacao.conversaId, conversaId), eq(filaDeAprovacao.estado, 'pendente')),
      )
      if (!pendente) throw new Error('A resposta não entrou na fila.')
      return pendente
    },

    /** Pendentes do agente, da mais antiga à mais nova. */
    async pendentes(vendedorId: IdVendedor): Promise<RespostaEmAprovacao[]> {
      return escopo
        .selecionar(
          filaDeAprovacao,
          and(eq(filaDeAprovacao.vendedorId, vendedorId), eq(filaDeAprovacao.estado, 'pendente')),
        )
        .orderBy(asc(filaDeAprovacao.criadoEm))
    },

    /** Decide uma pendente. `false` se ela não existe ou já foi decidida. */
    async decidir(
      id: string,
      decisao: DecisaoDaAprovacao,
      por: IdUsuarioDaConta,
      agora: Instante,
    ): Promise<boolean> {
      await exigirDaConta(escopo, { usuarios: [por] })
      const linhas = await escopo
        .atualizar(
          filaDeAprovacao,
          {
            estado: decisao.estado,
            textoFinal: decisao.estado === 'editada' ? decisao.textoFinal : null,
            decididaPor: por,
            decididaEm: agora,
            atualizadoEm: agora,
          },
          and(eq(filaDeAprovacao.id, id), eq(filaDeAprovacao.estado, 'pendente')),
        )
        .returning({ id: filaDeAprovacao.id })
      return linhas.length > 0
    },

    /** Conversas do agente com ao menos uma resposta aprovada (a conta das 20). */
    async conversasAprovadas(vendedorId: IdVendedor): Promise<number> {
      const [linha] = await escopo.selecionarCampos(
        { n: countDistinct(filaDeAprovacao.conversaId) },
        filaDeAprovacao,
        and(
          eq(filaDeAprovacao.vendedorId, vendedorId),
          inArray(filaDeAprovacao.estado, ['aprovada', 'editada']),
        ),
      )
      return linha?.n ?? 0
    },
  }
}
