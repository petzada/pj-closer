// Validação do lead (RF12) no banco principal, só por `daConta`: os pendentes a conferir, a gravação
// do estado (`leads.validacao`, `leads.validado_em` e o WhatsApp conhecido) e a contagem do que
// consome cota. A regra fica em `shared/base/validacao.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gt, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm'
import type { EstadoDaValidacao } from '../../../contratos/base'
import type { EstadoDoWhatsapp } from '../../../contratos/busca'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta } from '../../dono'
import { leads } from '../../esquema'

/** Leads por lote do D1. */
const LOTE = 50

export interface LeadPendente {
  id: string
  telefone: string
  cnpj: string | null
  contadorMarcadoEm: Instante | null
  whatsapp: EstadoDoWhatsapp
}

/**
 * Os leads da conta ainda `pendente`, do mais antigo para o mais novo, sem os de `pular` (os tentados
 * há pouco, que esperam a vez). A lista vai como um parâmetro JSON (`json_each`): cabe qualquer
 * tamanho no limite de 100 parâmetros do D1.
 */
export async function leadsPendentesDaConta(
  d1: D1Database,
  contaId: IdConta,
  limite: number,
  pular: string[] = [],
): Promise<LeadPendente[]> {
  return daConta(d1, contaId)
    .selecionarCampos(
      {
        id: leads.id,
        telefone: leads.telefone,
        cnpj: leads.cnpj,
        contadorMarcadoEm: leads.contadorMarcadoEm,
        whatsapp: leads.whatsapp,
      },
      leads,
      pular.length > 0
        ? and(
            eq(leads.validacao, 'pendente'),
            sql`${leads.id} not in (select value from json_each(${JSON.stringify(pular)}))`,
          )!
        : eq(leads.validacao, 'pendente'),
    )
    .orderBy(asc(leads.criadoEm), asc(leads.id))
    .limit(limite)
}

/**
 * Registro das tentativas de validação da conta (`TentativasDaValidacao` de `shared/base/validacao`)
 * em `leads.validacao_tentada_em`. Só conta e só marca lead ainda `pendente`.
 */
export function tentativasDaValidacao(d1: D1Database, contaId: IdConta) {
  const escopo = daConta(d1, contaId)
  return {
    /** Leads pendentes da conta tentados depois de `instante` (estritamente). */
    async tentadosDepoisDe(instante: Instante): Promise<string[]> {
      const linhas = await escopo.selecionarCampos(
        { id: leads.id },
        leads,
        and(eq(leads.validacao, 'pendente'), gt(leads.validacaoTentadaEm, instante))!,
      )
      return linhas.map((linha) => linha.id)
    },
    async registrar(leadIds: string[], agora: Instante): Promise<void> {
      for (let i = 0; i < leadIds.length; i += LOTE) {
        await escopo.atualizar(
          leads,
          { validacaoTentadaEm: agora },
          and(inArray(leads.id, leadIds.slice(i, i + LOTE)), eq(leads.validacao, 'pendente'))!,
        )
      }
    },
  }
}

export interface DecisaoDaValidacao {
  leadId: string
  validacao: EstadoDaValidacao
  /** O WhatsApp que se ficou sabendo agora. `null`: não mexe em `leads.whatsapp`. */
  whatsapp: EstadoDoWhatsapp | null
}

/**
 * Grava as decisões, em lotes do D1. Só altera lead ainda `pendente` (outra validação no meio não
 * é desfeita). `validado_em` fica com `agora` quando o estado sai de `pendente`. Devolve quantos
 * leads foram gravados.
 */
export async function gravarValidacoes(
  d1: D1Database,
  contaId: IdConta,
  decisoes: DecisaoDaValidacao[],
  agora: Instante,
): Promise<number> {
  const escopo = daConta(d1, contaId)
  let gravados = 0
  for (let i = 0; i < decisoes.length; i += LOTE) {
    const [primeira, ...demais] = decisoes.slice(i, i + LOTE).map((decisao) =>
      escopo
        .atualizar(
          leads,
          {
            validacao: decisao.validacao,
            ...(decisao.validacao === 'pendente' ? {} : { validadoEm: agora }),
            ...(decisao.whatsapp ? { whatsapp: decisao.whatsapp } : {}),
          },
          and(eq(leads.id, decisao.leadId), eq(leads.validacao, 'pendente'))!,
        )
        .returning({ id: leads.id }),
    )
    const resultados = await escopo.lote([primeira!, ...demais])
    gravados += resultados.reduce((total, linhas) => total + (linhas as unknown[]).length, 0)
  }
  return gravados
}

/**
 * Empresas que consomem cota no período `[de, ate)`: abordadas (primeira mensagem) no período e
 * válidas (D8.3). Inativa, inválida, contador e pendente não contam. Conta empresas distintas: dois
 * leads com o mesmo CNPJ (telefones diferentes da mesma empresa) são uma empresa só; o lead sem CNPJ
 * conta por ele mesmo.
 */
export async function empresasQueConsomemCota(
  d1: D1Database,
  contaId: IdConta,
  de: Instante,
  ate: Instante,
): Promise<number> {
  const [linha] = await daConta(d1, contaId).selecionarCampos(
    { total: sql<number>`count(distinct coalesce(${leads.cnpj}, ${leads.id}))` },
    leads,
    and(
      isNotNull(leads.abordadoEm),
      gte(leads.abordadoEm, de),
      lt(leads.abordadoEm, ate),
      eq(leads.validacao, 'valida'),
    )!,
  )
  return Number(linha?.total ?? 0)
}
