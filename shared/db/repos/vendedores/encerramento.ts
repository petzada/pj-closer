// Fim do vendedor adicional no banco (decisões, seção 16, "Instâncias e remoção", regras 3, 4, 5 e
// 6). A ordem de tudo, com a remoção da instância no provedor no meio, é de
// `shared/vendedores/encerramento.ts`; aqui ficam os passos de dados, cada um repetível.
//
// A linha do vendedor nunca é apagada de fato: as conversas abordadas ficam como histórico, com o
// nome dele, e seguem travando as empresas ("uma empresa, um vendedor"). Sai o perfil e as conversas
// sem abordagem. O vendedor principal nunca passa por aqui.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, isNull, ne, sql, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { FIM_DO_ADICIONAL_VENCIDO_MS } from '../../../assinatura/adicional'
import type { Instante } from '../../../contratos/tempo'
import type { IdVendedor } from '../../../contratos/vendedor'
import { daConta, entreContas } from '../../dono'
import { campanhas, conversas, perfisDosVendedores, vendedores } from '../../esquema'

/**
 * Seção 16, regra 3: a instância do adicional vencido sai 7 dias depois do vencimento (é quando a
 * vaga encerra, `FIM_DO_ADICIONAL_VENCIDO_MS`; até lá a pessoa ainda pode pagar e reativar).
 */
export const ESPERA_DO_ADICIONAL_VENCIDO_MS = FIM_DO_ADICIONAL_VENCIDO_MS

export interface VendedorParaEncerrar {
  contaId: IdConta
  vendedorId: IdVendedor
}

/**
 * Vendedores adicionais que precisam terminar (ou terminar de sair), ainda não apagados:
 * - a vaga encerrada (reembolso, vaga liberada removida, encerramento pela cobrança);
 * - a vaga vencida há 7 dias (regra 3; nos 3 primeiros dias a pessoa ainda lê e responde);
 * - a vaga cancelada pela pessoa com o período pago no fim (regra 6);
 * - o vendedor já encerrado e não apagado (o provedor falhou: a rotina tenta de novo).
 */
export async function vendedoresParaEncerrar(
  d1: D1Database,
  agora: Instante,
  limite = 20,
): Promise<VendedorParaEncerrar[]> {
  const vencidoAte = agora - ESPERA_DO_ADICIONAL_VENCIDO_MS
  return entreContas(d1, 'fim do vendedor adicional: vencido, encerrado ou no fim do período')
    .selecionarCampos(
      { contaId: vendedores.contaId, vendedorId: vendedores.id },
      vendedores,
      and(
        eq(vendedores.papel, 'adicional'),
        isNull(vendedores.apagadoEm),
        sql`(${vendedores.estado} = 'encerrado' or exists (select 1 from adicionais a
          where a.conta_id = ${vendedores.contaId} and a.vendedor_id = ${vendedores.id} and (
            a.estado = 'encerrado'
            or (a.estado = 'vencido' and coalesce(a.vencido_em, a.periodo_ate, 0) <= ${vencidoAte})
            or (a.cancelado_em is not null and a.periodo_ate is not null
              and a.periodo_ate <= ${agora} and a.estado in ('ativo', 'em_tentativa')))))`,
      ) as SQL,
    )
    .orderBy(vendedores.encerradoEm, vendedores.id)
    .limit(limite)
}

/** Passos de dados do fim de UM vendedor adicional. Nada aqui toca o vendedor principal. */
export function repositorioDeEncerramento(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
) {
  const escopo = daConta(d1, contaId)
  const adicional = and(eq(vendedores.id, vendedorId), eq(vendedores.papel, 'adicional')) as SQL

  return {
    /**
     * Passo 1: o vendedor fica encerrado (o agendador para; a fila é cancelada por quem chama).
     * `false` se não é um vendedor adicional desta conta. Repetir não muda a data.
     */
    async marcarEncerrado(agora: Instante): Promise<boolean> {
      const linha = await escopo.primeiro(vendedores, adicional)
      if (!linha) return false
      if (linha.estado !== 'encerrado' || linha.encerradoEm === null) {
        await escopo.atualizar(
          vendedores,
          {
            estado: 'encerrado',
            encerradoEm: linha.encerradoEm ?? agora,
            atualizadoEm: agora,
          },
          adicional,
        )
      }
      return true
    },

    /** Campanhas do vendedor ainda não arquivadas (passo 3: são arquivadas por quem chama). */
    async campanhasParaArquivar(): Promise<string[]> {
      const linhas = await escopo.selecionarCampos(
        { id: campanhas.id },
        campanhas,
        and(eq(campanhas.vendedorId, vendedorId), ne(campanhas.estado, 'arquivada')) as SQL,
      )
      return linhas.map((linha) => linha.id)
    },

    /**
     * Passo 4: apaga o perfil e as conversas sem abordagem do vendedor (as mensagens e passagens
     * delas saem em cascata). As conversas abordadas ficam como histórico.
     */
    async apagarPerfilEConversasSemAbordagem(): Promise<void> {
      const linha = await escopo.primeiro(vendedores, adicional)
      if (!linha) return
      await escopo.apagar(perfisDosVendedores, eq(perfisDosVendedores.vendedorId, vendedorId))
      await escopo.apagar(
        conversas,
        and(eq(conversas.vendedorId, vendedorId), isNull(conversas.abordadoEm)) as SQL,
      )
    },

    /** Passo 5: o vendedor fica marcado como apagado. Repetir não muda a data. */
    async marcarApagado(agora: Instante): Promise<void> {
      await escopo.atualizar(
        vendedores,
        { apagadoEm: agora, atualizadoEm: agora },
        and(adicional, eq(vendedores.estado, 'encerrado'), isNull(vendedores.apagadoEm)) as SQL,
      )
    },
  }
}
