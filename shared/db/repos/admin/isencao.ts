// Remoção da isenção com o pedido de cancelamento que ela tirou (#397, decisão do fundador de
// 07/12/2026). A isenção dada pelo painel tira da conta a marca de cancelamento e a data de
// apagamento, e guarda as duas na auditoria (`canceladaEmAnterior`, `apagarEmAnterior`). Quando a
// isenção sai, o pedido volta a valer: `cancelada_em` = a data do pedido original e `apagar_em` =
// remoção + 30 dias. Não volta se houve pagamento confirmado desde a isenção ou se a conta tem
// outra assinatura que dê acesso.
//
// (Até a S1, #104, este arquivo era `fim-do-trial.ts` e tratava também o trial manual do painel,
// que saiu: sem teste grátis, PRD seção 14.)
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, ne, isNull, sql, type SQL } from 'drizzle-orm'
import { APAGAMENTO_DEPOIS_DO_PERIODO_MS } from '../../../assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { acoesAdministrativas, contas } from '../../esquema'

/**
 * Condição sobre `contas`: conta de cliente, sem a marca hoje e sem assinatura que dê acesso
 * (ativa ou em tentativa com cobrança em andamento) além da isenção que está saindo.
 */
function pedidoPodeVoltar(): SQL {
  return and(
    ne(contas.papel, 'fundador'),
    isNull(contas.canceladaEm),
    isNull(contas.apagarEm),
    sql`not exists (select 1 from assinaturas s
      where s.conta_id = ${contas.contaId}
        and s.meio <> 'isenta' and (s.estado = 'ativa'
          or (s.estado = 'em_tentativa' and s.iniciada_em is not null)))`,
  ) as SQL
}

/**
 * Houve pagamento confirmado na conta desde `desde` (quem pagou desistiu de cancelar; o pagamento
 * devolvido conta igual, porque `pago_em` fica na linha).
 */
const pagouDesde = (desde: SQL) =>
  sql`exists (select 1 from pagamentos p
    where p.conta_id = ${contas.contaId} and p.pago_em >= ${desde})`

/**
 * O pedido de cancelamento que volta quando a isenção sai. Chamado pela remoção (`acoes.ts`), antes
 * do lote que tira a isenção, e pela ficha da conta no painel, para avisar no diálogo antes de
 * confirmar. Devolve a data do pedido, ou `null`.
 */
export async function pedidoQueVoltaSemAIsencao(
  d1: D1Database,
  contaId: IdConta,
): Promise<Instante | null> {
  const [isencao] = await global(d1)
    .selecionar(
      acoesAdministrativas,
      and(
        eq(acoesAdministrativas.contaAlvo, contaId),
        eq(acoesAdministrativas.tipo, 'isentar_conta'),
      ) as SQL,
    )
    .orderBy(desc(acoesAdministrativas.criadoEm), desc(acoesAdministrativas.id))
    .limit(1)
  const canceladaEm = isencao?.detalhe?.canceladaEmAnterior
  if (!isencao || typeof canceladaEm !== 'number') return null
  const suspenso =
    (await daConta(d1, contaId).contar(
      contas,
      and(pedidoPodeVoltar(), sql`not ${pagouDesde(sql`${isencao.criadoEm}`)}`) as SQL,
    )) > 0
  return suspenso ? canceladaEm : null
}

/** Quando apagar a conta cujo pedido de cancelamento voltou em `voltouEm` (remoção da isenção). */
export function apagarDepoisDaRemocaoEm(voltouEm: Instante): Instante {
  return voltouEm + APAGAMENTO_DEPOIS_DO_PERIODO_MS
}
