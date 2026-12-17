// Ativação dos pagantes no painel administrativo (decisão do fundador, 25/11/2026). Ativação é a
// primeira resposta de uma empresa abordada pelo bot em até 7 dias depois do primeiro pagamento
// confirmado; renovar é o segundo pagamento confirmado, sem reembolso. As regras ficam em
// `shared/assinatura/ativacao.ts`; aqui só a leitura entre contas, de números e horários (nada de
// conversa). Fora: a conta do fundador e as contas de teste.
//
// Arquivo à parte do `admin.ts` de propósito: a visão geral muda em outros PRs (funil), e a
// ativação não depende de nada dela.
import type { D1Database } from '@cloudflare/workers-types'
import { desc, sql } from 'drizzle-orm'
import {
  resumirAtivacao,
  type AtivacaoDosPagantes,
  type PaganteNaAtivacao,
} from '../../../assinatura/ativacao'
import type { Instante } from '../../../contratos/tempo'
import { entreContas } from '../../dono'
import { contas } from '../../esquema'

const MOTIVO =
  'painel administrativo: ativação e renovação dos pagantes (primeiro pagamento e primeira resposta)'

/** Teto de contas lidas. Passando disso, a medida usa os pagantes mais recentes e avisa. */
export const LIMITE_DE_PAGANTES_NA_ATIVACAO = 5_000

/** Pagamentos confirmados da conta da linha, do primeiro ao último. */
const CONFIRMADOS = `from pagamentos p where p.conta_id = contas.id
  and p.estado in ('pago', 'reembolsado') and p.pago_em is not null`
const PRIMEIRO_PAGO = `(select min(p.pago_em) ${CONFIRMADOS})`

export interface AtivacaoNoPainel extends AtivacaoDosPagantes {
  /** Havia mais pagantes que o teto: a medida usa só os mais recentes. */
  truncado: boolean
}

/** Um pagante por conta de cliente que pagou ao menos uma vez, do mais recente ao mais antigo. */
export async function pagantesNaAtivacao(
  d1: D1Database,
  limite = LIMITE_DE_PAGANTES_NA_ATIVACAO,
): Promise<PaganteNaAtivacao[]> {
  const linhas = await entreContas(d1, MOTIVO)
    .selecionarCampos(
      {
        primeiroPagoEm: sql<number>`${sql.raw(PRIMEIRO_PAGO)}`,
        fimDoPrimeiroPeriodo: sql<number | null>`${sql.raw(
          `(select p.periodo_ate ${CONFIRMADOS} order by p.pago_em, p.id limit 1)`,
        )}`,
        segundoPagamento: sql<string | null>`${sql.raw(
          `(select p.estado ${CONFIRMADOS} order by p.pago_em, p.id limit 1 offset 1)`,
        )}`,
        primeiraRespostaEm: sql<number | null>`${sql.raw(
          `(select min(c.respondeu_em) from conversas c where c.conta_id = contas.id
            and c.origem = 'bot' and c.respondeu_em >= ${PRIMEIRO_PAGO})`,
        )}`,
      },
      contas,
      sql`${contas.papel} <> 'fundador' and ${contas.teste} = 0
        and exists (select 1 ${sql.raw(CONFIRMADOS)})`,
    )
    .orderBy(desc(sql.raw(PRIMEIRO_PAGO)))
    .limit(limite)
  return linhas.map((linha) => ({
    primeiroPagoEm: Number(linha.primeiroPagoEm),
    fimDoPrimeiroPeriodo:
      linha.fimDoPrimeiroPeriodo === null ? null : Number(linha.fimDoPrimeiroPeriodo),
    primeiraRespostaEm: linha.primeiraRespostaEm === null ? null : Number(linha.primeiraRespostaEm),
    segundoPagamento:
      linha.segundoPagamento === 'pago' || linha.segundoPagamento === 'reembolsado'
        ? linha.segundoPagamento
        : null,
  }))
}

/** Os números da ativação para a visão geral do painel. */
export async function ativacaoNoPainel(d1: D1Database, agora: Instante): Promise<AtivacaoNoPainel> {
  const pagantes = await pagantesNaAtivacao(d1, LIMITE_DE_PAGANTES_NA_ATIVACAO + 1)
  const truncado = pagantes.length > LIMITE_DE_PAGANTES_NA_ATIVACAO
  return {
    ...resumirAtivacao(pagantes.slice(0, LIMITE_DE_PAGANTES_NA_ATIVACAO), agora),
    truncado,
  }
}
