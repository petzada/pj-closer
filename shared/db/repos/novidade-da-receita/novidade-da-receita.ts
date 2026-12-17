// Novidade das empresas novas da Receita (decisão do fundador, 30/11/2026): um e-mail por conta,
// sem desconto, para dois públicos:
// - `nao_assinou`: fez o cadastro (ou chegou ao checkout) e nunca pagou. Convite para o `/assinar`.
// - `saiu`: já pagou e não assina mais (cancelou, pediu reembolso ou deixou vencer). Convite para
//   voltar, com o WhatsApp de suporte do fundador.
// Ficam de fora a conta do fundador, as de teste, quem pediu para não receber ofertas, quem assina
// (inclusive quem cancelou e ainda está no período pago), quem está em trial e a conta que vai ser
// apagada em menos de 24 h.
//
// A chave liga/desliga fica em `configuracoes` (padrão: desligada). Ligada, o módulo `recuperacao`
// do motor põe na fila um lote por passada, para a campanha não tomar a fila de e-mails de uma vez
// (o envio é de 20 por minuto, e as passagens dividem a mesma fila). O público é conferido de novo
// na hora do envio (`publicoDaNovidade`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, isNotNull, sql, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { entreContas, global } from '../../dono'
import { configuracoes, contas, emails } from '../../esquema'
import { repositorioDeEmails } from '../emails/emails'

export type PublicoDaNovidade = 'nao_assinou' | 'saiu'

/** Linha da chave liga/desliga em `configuracoes`. */
export const CHAVE_DA_NOVIDADE = 'novidade_da_receita'
/** Chave do e-mail na fila: a mesma para os dois públicos, para sair um só por conta. */
export const CHAVE_DO_EMAIL_DA_NOVIDADE = 'novidade_da_receita'
/** Contas postas na fila por passada do motor (a cada 5 minutos). */
export const LOTE_DA_NOVIDADE = 25

export async function novidadeLigada(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(configuracoes, eq(configuracoes.chave, CHAVE_DA_NOVIDADE))
  return linha?.valor === 'ligada'
}

/**
 * Liga ou desliga a campanha. Desligada, nenhuma conta nova entra na fila e os e-mails que já
 * estavam nela são descartados na hora do envio.
 */
export async function ligarNovidade(d1: D1Database, ligada: boolean, agora: Instante) {
  const valor = ligada ? 'ligada' : 'desligada'
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_DA_NOVIDADE, valor, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
}

/** Já pagou alguma vez (o reembolso conta: a pessoa usou o PJ Closer). */
function jaPagouSql(coluna: SQL): SQL {
  return sql`exists (select 1 from pagamentos p where p.conta_id = ${coluna}
    and p.estado in ('pago', 'reembolsado'))`
}

/** Assina hoje: isenta, ativa (mesmo com o cancelamento pedido), em nova tentativa ou vencida há pouco. */
function assinaSql(coluna: SQL): SQL {
  return sql`exists (select 1 from assinaturas a where a.conta_id = ${coluna}
    and (a.meio = 'isenta' or a.estado in ('ativa', 'em_tentativa', 'vencida_leitura')))`
}

/** O que vale para os dois públicos. */
function baseSql(coluna: SQL, agora: Instante): SQL {
  return sql`exists (select 1 from contas c where c.id = ${coluna} and c.papel = 'cliente'
      and c.teste = 0 and c.ofertas_recusadas_em is null
      and (c.apagar_em is null or c.apagar_em > ${agora + DIA_MS})
      and (c.trial_ate is null or c.trial_ate <= ${agora}))
    and not ${assinaSql(coluna)}`
}

/** O público da conta, em SQL: `saiu`, `nao_assinou` ou nulo (fora). */
function publicoSql(coluna: SQL, agora: Instante): SQL<PublicoDaNovidade | null> {
  return sql<PublicoDaNovidade | null>`case
    when not (${baseSql(coluna, agora)}) then null
    when ${jaPagouSql(coluna)} then 'saiu'
    when exists (select 1 from contas c2 where c2.id = ${coluna} and c2.cancelada_em is null)
      then 'nao_assinou'
    else null end`
}

/** Contas que ainda não receberam a novidade e estão num dos públicos, das mais novas às antigas. */
export async function contasParaNovidade(
  d1: D1Database,
  agora: Instante,
  limite = LOTE_DA_NOVIDADE,
): Promise<{ contaId: IdConta; publico: PublicoDaNovidade }[]> {
  const publico = publicoSql(sql`${contas.contaId}`, agora)
  const linhas = await entreContas(d1, 'novidade da Receita: contas para o e-mail')
    .selecionarCampos(
      { contaId: contas.contaId, publico },
      contas,
      and(
        sql`${publico} is not null`,
        sql`not exists (select 1 from emails e where e.conta_id = ${contas.contaId}
          and e.chave = ${CHAVE_DO_EMAIL_DA_NOVIDADE})`,
      ),
    )
    .orderBy(asc(contas.criadoEm))
    .limit(limite)
  return linhas.flatMap((linha) =>
    linha.publico ? [{ contaId: linha.contaId as IdConta, publico: linha.publico }] : [],
  )
}

/** O público da conta agora (conferido na hora do envio), ou `null` se ela saiu dos dois. */
export async function publicoDaNovidade(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<PublicoDaNovidade | null> {
  const [linha] = await entreContas(d1, 'novidade da Receita: confere na hora do envio')
    .selecionarCampos(
      { publico: publicoSql(sql`${contas.contaId}`, agora) },
      contas,
      eq(contas.contaId, contaId),
    )
    .limit(1)
  return linha?.publico ?? null
}

/** Põe o e-mail na fila. `false` se a conta já tinha recebido (a chave é única por conta). */
export function enfileirarNovidade(
  d1: D1Database,
  contaId: IdConta,
  publico: PublicoDaNovidade,
  agora: Instante,
): Promise<boolean> {
  return repositorioDeEmails(d1, contaId).enfileirar(
    {
      tipo: 'novidade_da_receita',
      chave: CHAVE_DO_EMAIL_DA_NOVIDADE,
      dados: { novidade: publico },
    },
    agora,
  )
}

export interface ResumoDaNovidade {
  ligada: boolean
  /** Contas que ainda vão entrar na fila, por público. */
  faltam: { naoAssinou: number; saiu: number }
  /** E-mails na fila, ainda sem sair. */
  naFila: number
  enviados: number
  abertos: number
  clicados: number
  descartados: number
}

/** Números do painel (`/admin/recuperacao`). */
export async function resumoDaNovidade(
  d1: D1Database,
  agora: Instante = Date.now(),
): Promise<ResumoDaNovidade> {
  const plataforma = entreContas(d1, 'novidade da Receita: números do painel')
  const daNovidade = eq(emails.chave, CHAVE_DO_EMAIL_DA_NOVIDADE)
  const [ligada, faltam, naFila, enviados, abertos, clicados, descartados] = await Promise.all([
    novidadeLigada(d1),
    contasParaNovidade(d1, agora, 5000),
    plataforma.contar(emails, and(daNovidade, sql`${emails.estado} in ('pendente', 'enviando')`)),
    plataforma.contar(emails, and(daNovidade, eq(emails.estado, 'enviado'))),
    plataforma.contar(emails, and(daNovidade, isNotNull(emails.abertoEm))),
    plataforma.contar(emails, and(daNovidade, isNotNull(emails.clicadoEm))),
    plataforma.contar(emails, and(daNovidade, eq(emails.estado, 'descartado'))),
  ])
  return {
    ligada,
    faltam: {
      naoAssinou: faltam.filter((f) => f.publico === 'nao_assinou').length,
      saiu: faltam.filter((f) => f.publico === 'saiu').length,
    },
    naFila,
    enviados,
    abertos,
    clicados,
    descartados,
  }
}
