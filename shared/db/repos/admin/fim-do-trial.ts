// Fim do trial de quem tinha pedido o cancelamento (decisão do fundador, 18/11/2026). O trial dado
// pelo painel tira da conta a marca de cancelamento e a data de apagamento, e guarda as duas na
// auditoria da concessão (`canceladaEmAnterior`, `apagarEmAnterior`). Se o trial acaba sem
// pagamento, o pedido de apagamento volta a valer: a conta recebe de volta `cancelada_em` (a data
// do pedido original) e `apagar_em` = fim do trial + 30 dias.
//
// O pedido fica "suspenso pelo trial" enquanto TUDO isto vale:
// - a conta é de cliente e não tem marca hoje;
// - a auditoria do ÚLTIMO trial concedido a ela registra a marca que saiu;
// - nenhum pagamento foi confirmado desde essa concessão (quem pagou desistiu de cancelar: a
//   marca não volta, nem depois que essa assinatura acabar por outro motivo; o pagamento
//   devolvido conta do mesmo jeito, porque `pago_em` fica na linha);
// - o fundador não isentou a conta desde essa concessão (a isenção é outro acesso dado por ele e
//   segue a regra dela);
// - a conta não tem assinatura que dê acesso (ativa, em tentativa com cobrança em andamento ou
//   isenta).
// Repor não se repete: com a marca de volta a conta sai da condição, e o que tira a marca depois
// (pagamento, isenção ou outro trial) cai num dos itens acima ou vira o "último trial".
//
// Dois caminhos usam a mesma condição: a rotina de manutenção do motor (prazo que vence sozinho) e
// a ação do painel que encerra o trial antes da hora (`acoes.ts`, no mesmo lote).
import type { D1Database } from '@cloudflare/workers-types'
import { and, desc, eq, isNotNull, isNull, lte, ne, sql, type SQL } from 'drizzle-orm'
import { APAGAMENTO_DEPOIS_DO_PERIODO_MS } from '../../../assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global } from '../../dono'
import { acoesAdministrativas, contas } from '../../esquema'

/** O último trial concedido à conta (a linha da auditoria). */
const ULTIMA_CONCESSAO = sql`(select u.id from acoes_administrativas u
  where u.conta_alvo = ${contas.contaId} and u.tipo = 'conceder_trial'
  order by u.criado_em desc, u.id desc limit 1)`

/** Um campo numérico do detalhe da última concessão de trial da conta. */
const daUltimaConcessao = (campo: 'canceladaEmAnterior' | 'apagarEmAnterior') =>
  sql<number | null>`(select json_extract(t.detalhe, ${`$.${campo}`}) from acoes_administrativas t
    where t.id = ${ULTIMA_CONCESSAO})`

/**
 * Condição sobre `contas`, comum ao trial e à isenção removida: conta de cliente, sem a marca hoje
 * e sem assinatura que dê acesso (ativa, em tentativa com cobrança em andamento ou isenta). Na
 * remoção da isenção (`isencaoSaindo`), a linha isenta é a que está saindo e não conta.
 */
function pedidoPodeVoltar({ isencaoSaindo = false } = {}): SQL {
  const isenta = isencaoSaindo ? sql`0` : sql`s.meio = 'isenta'`
  return and(
    ne(contas.papel, 'fundador'),
    isNull(contas.canceladaEm),
    isNull(contas.apagarEm),
    sql`not exists (select 1 from assinaturas s
      where s.conta_id = ${contas.contaId}
        and (${isenta} or (s.meio <> 'isenta' and (s.estado = 'ativa'
          or (s.estado = 'em_tentativa' and s.iniciada_em is not null)))))`,
  ) as SQL
}

/**
 * Houve pagamento confirmado na conta desde `desde` (quem pagou desistiu de cancelar; o pagamento
 * devolvido conta igual, porque `pago_em` fica na linha).
 */
const pagouDesde = (desde: SQL) =>
  sql`exists (select 1 from pagamentos p
    where p.conta_id = ${contas.contaId} and p.pago_em >= ${desde})`

/** Condição sobre `contas`: o pedido de apagamento da conta está suspenso pelo último trial. */
export function pedidoDeApagamentoSuspensoPeloTrial(): SQL {
  return and(
    pedidoPodeVoltar(),
    sql`exists (select 1 from acoes_administrativas t
      where t.id = ${ULTIMA_CONCESSAO}
        and json_extract(t.detalhe, '$.canceladaEmAnterior') is not null
        and not ${pagouDesde(sql`t.criado_em`)}
        and not exists (select 1 from acoes_administrativas i
          where i.conta_alvo = ${contas.contaId} and i.tipo = 'isentar_conta'
            and i.criado_em >= t.criado_em))`,
  ) as SQL
}

/**
 * O pedido de cancelamento que a isenção tirou volta quando ela é removida (#397, decisão do
 * fundador de 07/12/2026), igual ao fim do trial: `cancelada_em` = a data do pedido original (da
 * auditoria da última isenção, `canceladaEmAnterior`) e `apagar_em` = remoção + 30 dias. Não volta
 * se houve pagamento confirmado desde a isenção ou se a conta tem outra assinatura que dê acesso.
 * Chamado pela remoção (`acoes.ts`), antes do lote que tira a isenção, e pela ficha da conta no
 * painel, para avisar no diálogo antes de confirmar. Devolve a data do pedido, ou `null`.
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
      and(
        pedidoPodeVoltar({ isencaoSaindo: true }),
        sql`not ${pagouDesde(sql`${isencao.criadoEm}`)}`,
      ) as SQL,
    )) > 0
  return suspenso ? canceladaEm : null
}

export interface PedidoSuspenso {
  /** Quando o usuário pediu o cancelamento (a marca que o trial tirou). */
  canceladaEm: Instante
  /** A data de apagamento que valia antes do trial. Só para a auditoria. */
  apagarEmAnterior: Instante | null
}

/** O pedido de apagamento que o último trial da conta suspendeu, se ainda estiver suspenso. */
export async function pedidoSuspensoDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<PedidoSuspenso | null> {
  const [linha] = await daConta(d1, contaId)
    .selecionarCampos(
      {
        canceladaEm: daUltimaConcessao('canceladaEmAnterior'),
        apagarEmAnterior: daUltimaConcessao('apagarEmAnterior'),
      },
      contas,
      pedidoDeApagamentoSuspensoPeloTrial(),
    )
    .limit(1)
  if (!linha || typeof linha.canceladaEm !== 'number') return null
  return {
    canceladaEm: linha.canceladaEm,
    apagarEmAnterior: typeof linha.apagarEmAnterior === 'number' ? linha.apagarEmAnterior : null,
  }
}

/** Quando apagar a conta cujo trial acabou em `fimDoTrial` sem pagamento. */
export function apagarDepoisDoTrialEm(fimDoTrial: Instante): Instante {
  return fimDoTrial + APAGAMENTO_DEPOIS_DO_PERIODO_MS
}

export interface MarcaReposta {
  contaId: IdConta
  canceladaEm: Instante | null
  apagarEm: Instante | null
}

/**
 * Devolve a marca de cancelamento e a data de apagamento às contas cujo trial já acabou sem
 * pagamento. Uma consulta só, com a condição dentro dela: rodar de novo não muda nada, e a conta
 * que pagar ou ganhar outro acesso no meio do caminho fica de fora.
 */
export async function reporMarcasDeTrialVencido(
  d1: D1Database,
  agora: Instante,
): Promise<MarcaReposta[]> {
  const valores = {
    canceladaEm: daUltimaConcessao('canceladaEmAnterior'),
    apagarEm: sql`${contas.trialAte} + ${APAGAMENTO_DEPOIS_DO_PERIODO_MS}`,
    atualizadoEm: agora,
  }
  return entreContas(d1, 'manutenção: trial acabou sem pagamento e o pedido de apagamento volta')
    .atualizar(
      contas,
      valores as never,
      and(
        isNotNull(contas.trialAte),
        lte(contas.trialAte, agora),
        pedidoDeApagamentoSuspensoPeloTrial(),
      ) as SQL,
    )
    .returning({
      contaId: contas.contaId,
      canceladaEm: contas.canceladaEm,
      apagarEm: contas.apagarEm,
    })
}
