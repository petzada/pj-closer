// Repositório dos e-mails de progresso da primeira semana (decisão do fundador, 25/11/2026): para
// quem pagou há 3 ou 6 dias e não entra no PJ Closer há 48 h. Regras em
// `shared/assinatura/ativacao.ts`; texto em `shared/email/progresso.ts`.
//
// Quem chama:
// - módulo `recuperacao` do motor: `contasParaEmailDeProgresso` e `enfileirarEmailDeProgresso`;
// - envio de e-mail: `repositorioDeProgresso(...).situacao()` e `progressoLigado`, para conferir na
//   hora do envio;
// - painel administrativo: `progressoLigado` e `ligarProgresso` (chave liga/desliga, sem deploy).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, inArray, isNotNull, min, sql } from 'drizzle-orm'
import {
  DIAS_DOS_EMAILS_DE_PROGRESSO,
  JANELA_DA_ATIVACAO_MS,
  SEM_ACESSO_PARA_PROGRESSO_MS,
  chaveDoEmailDeProgresso,
  type NumeroDoEmailDeProgresso,
} from '../../../assinatura/ativacao'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { daConta, entreContas, global } from '../../dono'
import { assinaturas, configuracoes, contas, pagamentos } from '../../esquema'
import { repositorioDeEmails } from '../emails/emails'

/** O que decide se o e-mail de progresso ainda vale para a conta, lido na hora do envio. */
export interface SituacaoDoProgresso {
  /** Primeiro pagamento confirmado (pago ou reembolsado depois). `null`: nunca pagou. */
  primeiroPagoEm: Instante | null
  /** Algum pagamento foi reembolsado (a garantia foi usada). */
  reembolsou: boolean
  /** A assinatura está ativa agora. */
  assinaturaAtiva: boolean
  ultimoAcessoEm: Instante | null
  /** Pediu para não receber e-mails de oferta e lembretes, cancelou ou é conta de teste. */
  excluida: string | null
}

export function repositorioDeProgresso(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  return {
    async situacao(): Promise<SituacaoDoProgresso | null> {
      const conta = await escopo.primeiro(contas)
      if (!conta) return null
      const [pagos, assinatura] = await Promise.all([
        escopo
          .selecionarCampos(
            {
              estado: pagamentos.estado,
              primeiro: min(pagamentos.pagoEm),
            },
            pagamentos,
            and(inArray(pagamentos.estado, ['pago', 'reembolsado']), isNotNull(pagamentos.pagoEm)),
          )
          .groupBy(pagamentos.estado),
        escopo.primeiro(assinaturas),
      ])
      const primeiros = pagos.map((p) => Number(p.primeiro)).filter((n) => Number.isFinite(n))
      const excluida =
        conta.papel !== 'cliente'
          ? 'conta do fundador'
          : conta.teste
            ? 'conta de teste'
            : conta.canceladaEm !== null || conta.apagarEm !== null
              ? 'a conta pediu o cancelamento'
              : conta.ofertasRecusadasEm !== null
                ? 'a pessoa pediu para não receber estes e-mails'
                : null
      return {
        primeiroPagoEm: primeiros.length ? Math.min(...primeiros) : null,
        reembolsou: pagos.some((p) => p.estado === 'reembolsado'),
        assinaturaAtiva: assinatura?.estado === 'ativa' && assinatura.meio !== 'isenta',
        ultimoAcessoEm: conta.ultimoAcessoEm,
        excluida,
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Chave liga/desliga (painel administrativo)
// ---------------------------------------------------------------------------------------------

const CHAVE_DO_PROGRESSO = 'emails_de_progresso'

/** Os e-mails de progresso estão ligados? Ligados por padrão (sem linha em `configuracoes`). */
export async function progressoLigado(d1: D1Database): Promise<boolean> {
  const linha = await global(d1).primeiro(
    configuracoes,
    eq(configuracoes.chave, CHAVE_DO_PROGRESSO),
  )
  return linha?.valor !== 'desligada'
}

/**
 * Liga ou desliga os e-mails de progresso. Desligados, nenhum entra na fila e os que estavam nela
 * são descartados na hora do envio.
 */
export async function ligarProgresso(d1: D1Database, ligada: boolean, agora: Instante) {
  const valor = ligada ? 'ligada' : 'desligada'
  await global(d1)
    .inserir(configuracoes, { chave: CHAVE_DO_PROGRESSO, valor, atualizadoEm: agora })
    .onConflictDoUpdate({ target: configuracoes.chave, set: { valor, atualizadoEm: agora } })
}

// ---------------------------------------------------------------------------------------------
// Rotina da plataforma (atravessa contas)
// ---------------------------------------------------------------------------------------------

const PRIMEIRO_PAGO = sql`(select min(p.pago_em) from pagamentos p where p.conta_id = ${contas.contaId}
  and p.estado in ('pago', 'reembolsado') and p.pago_em is not null)`

/**
 * Contas na vez do e-mail de progresso `numero`: cliente (sem fundador nem teste), sem pedido de
 * cancelamento nem de não receber, assinatura ativa, nenhum pagamento reembolsado, primeiro
 * pagamento entre o dia do e-mail e o fim da sua vez (o dia do próximo, ou os 7 dias), 48 h sem
 * entrar (o primeiro pagamento é o piso) e o e-mail ainda não está na fila.
 */
export async function contasParaEmailDeProgresso(
  d1: D1Database,
  agora: Instante,
  numero: NumeroDoEmailDeProgresso,
  limite = 100,
): Promise<IdConta[]> {
  // A vez do 1 vai do dia 3 ao dia 6; a do 2, do dia 6 ao fim da primeira semana.
  const [dia1, dia2] = DIAS_DOS_EMAILS_DE_PROGRESSO
  const desde = (numero === 1 ? dia1 : dia2) * DIA_MS
  const ate = numero === 1 ? dia2 * DIA_MS : JANELA_DA_ATIVACAO_MS
  const linhas = await entreContas(d1, `ativação: pagantes da primeira semana, e-mail ${numero}`)
    .selecionarCampos(
      { contaId: contas.contaId },
      contas,
      and(
        eq(contas.papel, 'cliente'),
        eq(contas.teste, false),
        sql`${contas.canceladaEm} is null and ${contas.apagarEm} is null`,
        sql`${contas.ofertasRecusadasEm} is null`,
        sql`${PRIMEIRO_PAGO} <= ${agora - desde} and ${PRIMEIRO_PAGO} > ${agora - ate}`,
        sql`max(coalesce(${contas.ultimoAcessoEm}, 0), ${PRIMEIRO_PAGO}) <= ${agora - SEM_ACESSO_PARA_PROGRESSO_MS}`,
        sql`not exists (select 1 from pagamentos p where p.conta_id = ${contas.contaId}
          and p.estado = 'reembolsado')`,
        sql`exists (select 1 from assinaturas a where a.conta_id = ${contas.contaId}
          and a.estado = 'ativa' and a.meio <> 'isenta')`,
        sql`not exists (select 1 from emails e where e.conta_id = ${contas.contaId}
          and e.chave = ${chaveDoEmailDeProgresso(numero)})`,
      ),
    )
    .orderBy(asc(contas.criadoEm))
    .limit(limite)
  return linhas.map((linha) => linha.contaId)
}

/** Põe o e-mail de progresso `numero` na fila da conta. `false` se ele já estava lá. */
export function enfileirarEmailDeProgresso(
  d1: D1Database,
  contaId: IdConta,
  numero: NumeroDoEmailDeProgresso,
  agora: Instante,
): Promise<boolean> {
  return repositorioDeEmails(d1, contaId).enfileirar(
    {
      tipo: 'progresso_da_ativacao',
      chave: chaveDoEmailDeProgresso(numero),
      dados: { progressoNumero: numero },
    },
    agora,
  )
}
