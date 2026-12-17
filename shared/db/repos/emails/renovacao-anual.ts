// E-mail da renovação do plano anual (decisões, seção 17, "Renovação automática em 1x"): 7 dias
// antes de a assinatura anual renovar, a pessoa recebe a data, o valor gravado e como cancelar.
//
// Quem chama: o módulo `email` do motor, a cada minuto, antes de enviar a fila. A escolha atravessa
// contas (rotina da plataforma); o envio confere de novo, na hora, se o aviso ainda vale
// (`motivoParaDescartar`, `shared/email/envio.ts`).
//
// Um e-mail por período: a chave leva a assinatura e a data da renovação (`proximaCobrancaEm`), e a
// fila (`emails`, única por conta e chave) faz a repetição da rotina não mandar dois. Se a
// renovação for adiada (mês grátis da indicação), a data muda, a chave também, e o aviso do novo
// período sai de novo 7 dias antes da nova data.
//
// O valor e o plano são os da cobrança da renovação (`precoNaData`, seção 20): com a descida do
// Completo marcada para até a data, a renovação sai no Essencial (R$ 383,20), não pelo gravado.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gt, isNotNull, isNull, lte, sql, type SQL } from 'drizzle-orm'
import { planoEm, precoNaData } from '../../../assinatura/planos'
import type { PlanoDaAssinatura } from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { entreContas } from '../../dono'
import { assinaturas } from '../../esquema'
import { repositorioDeEmails } from './emails'

/** Quanto antes da renovação o aviso sai. */
export const ANTECEDENCIA_DO_AVISO_DE_RENOVACAO_MS = 7 * DIA_MS

/** Chave do aviso na fila: um por assinatura e data de renovação. */
export function chaveDoAvisoDeRenovacao(assinaturaId: string, renovacaoEm: Instante): string {
  return `renovacao_anual:${assinaturaId}:${renovacaoEm}`
}

export interface RenovacaoAnualParaAvisar {
  contaId: IdConta
  assinaturaId: string
  renovacaoEm: Instante
  /** O que a renovação cobra (`precoNaData`), não o preço gravado. */
  valorCentavos: number
  /** O plano em que a assinatura renova. */
  plano: PlanoDaAssinatura
}

/**
 * Assinaturas anuais na vez do aviso: ativas, no cartão, sem cancelamento, com a renovação nos
 * próximos 7 dias (horário "não antes de": `renovacao - 7 dias <= agora < renovacao`), de cliente
 * (sem o fundador) que não pediu para apagar a conta, e cujo aviso deste período ainda não está na
 * fila. Mensal, isenta, em nova tentativa, vencida e encerrada ficam de fora.
 */
export async function renovacoesAnuaisParaAvisar(
  d1: D1Database,
  agora: Instante,
  limite = 100,
): Promise<RenovacaoAnualParaAvisar[]> {
  const linhas = await entreContas(
    d1,
    'e-mail da renovação anual: assinaturas que renovam em 7 dias',
  )
    .selecionarCampos(
      {
        contaId: assinaturas.contaId,
        assinaturaId: assinaturas.id,
        renovacaoEm: assinaturas.proximaCobrancaEm,
        precoCentavos: assinaturas.precoCentavos,
        plano: assinaturas.plano,
        descidaDoPlanoEm: assinaturas.descidaDoPlanoEm,
        precoAntesDoCompletoCentavos: assinaturas.precoAntesDoCompletoCentavos,
      },
      assinaturas,
      and(
        eq(assinaturas.ciclo, 'anual'),
        eq(assinaturas.estado, 'ativa'),
        eq(assinaturas.meio, 'cartao'),
        isNull(assinaturas.canceladaEm),
        isNotNull(assinaturas.proximaCobrancaEm),
        gt(assinaturas.proximaCobrancaEm, agora),
        lte(assinaturas.proximaCobrancaEm, agora + ANTECEDENCIA_DO_AVISO_DE_RENOVACAO_MS),
        sql`exists (select 1 from contas c where c.id = ${assinaturas.contaId}
          and c.papel = 'cliente' and c.cancelada_em is null and c.apagar_em is null)`,
        sql`not exists (select 1 from emails e where e.conta_id = ${assinaturas.contaId}
          and e.chave = 'renovacao_anual:' || ${assinaturas.id} || ':' || ${assinaturas.proximaCobrancaEm})`,
      ) as SQL,
    )
    .orderBy(asc(assinaturas.proximaCobrancaEm))
    .limit(limite)
  return linhas.map((linha) => {
    const renovacaoEm = Number(linha.renovacaoEm)
    const gravado = { ...linha, ciclo: 'anual' as const }
    return {
      contaId: linha.contaId as IdConta,
      assinaturaId: linha.assinaturaId,
      renovacaoEm,
      valorCentavos: precoNaData(gravado, renovacaoEm),
      plano: planoEm(gravado, renovacaoEm),
    }
  })
}

/**
 * Põe na fila o aviso de renovação de cada assinatura anual na vez. Aguenta repetição: o que já
 * está na fila não entra de novo. Devolve quantos entraram agora.
 */
export async function enfileirarAvisosDeRenovacaoAnual(
  d1: D1Database,
  agora: Instante,
): Promise<number> {
  let entraram = 0
  for (const r of await renovacoesAnuaisParaAvisar(d1, agora)) {
    const novo = await repositorioDeEmails(d1, r.contaId).enfileirar(
      {
        tipo: 'renovacao_anual',
        chave: chaveDoAvisoDeRenovacao(r.assinaturaId, r.renovacaoEm),
        dados: {
          assinaturaId: r.assinaturaId,
          renovacaoEm: r.renovacaoEm,
          valorCentavos: r.valorCentavos,
          plano: r.plano,
        },
      },
      agora,
    )
    if (novo) entraram += 1
  }
  return entraram
}
