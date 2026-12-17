// Funil único do painel novo do fundador (aba Funil de Números, `design/telas/admin-novo.html`):
// cadastros → concluíram o cadastro → abriram o pagamento → pagaram → conectaram o número →
// 1ª resposta, das contas de cliente criadas no período. Uma consulta só, que devolve contagens:
// nada de conteúdo de resposta, prévia, conversa ou oferta sai daqui.
import type { D1Database } from '@cloudflare/workers-types'
import { and, gte, sql, type SQL } from 'drizzle-orm'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { entreContas } from '../../dono'
import { contas } from '../../esquema'
import { mesEmBrasilia } from '../leads/leads'
import { MARCA_DO_PASSO_DO_FUNIL } from './admin'

const MOTIVO = 'painel administrativo: funil do cadastro à primeira resposta, em contagens'

export const PASSOS_DO_FUNIL_UNICO = [
  'cadastro',
  'concluiu',
  'abriu_pagamento',
  'pagou',
  'conectou',
  'primeira_resposta',
] as const
export type PassoDoFunilUnico = (typeof PASSOS_DO_FUNIL_UNICO)[number]

export const NOME_DO_PASSO_DO_FUNIL_UNICO: Record<PassoDoFunilUnico, string> = {
  cadastro: 'Cadastros',
  concluiu: 'Concluíram o cadastro',
  abriu_pagamento: 'Abriram o pagamento',
  pagou: 'Pagaram',
  conectou: 'Conectaram o número',
  primeira_resposta: '1ª resposta',
}

/**
 * O que marca cada passo, sobre a linha de `contas`. Os do meio são os mesmos do funil do
 * onboarding (`MARCA_DO_PASSO_DO_FUNIL`); a 1ª resposta é o primeiro evento `resposta` da conta
 * (lead que respondeu a uma abordagem), pelo índice `eventos_de_saude_conta_tipo_idx`.
 */
export const MARCA_DO_PASSO_DO_FUNIL_UNICO: Record<PassoDoFunilUnico, string> = {
  cadastro: '1 = 1',
  concluiu: `contas.onboarding_etapa = 'concluido'`,
  abriu_pagamento: MARCA_DO_PASSO_DO_FUNIL.pagamento,
  pagou: MARCA_DO_PASSO_DO_FUNIL.pagou,
  conectou: MARCA_DO_PASSO_DO_FUNIL.conexao,
  primeira_resposta: `exists (select 1 from eventos_de_saude es where es.conta_id = contas.id
    and es.tipo = 'resposta')`,
}

/** Período de cadastro das contas contadas: 7 dias, 30 dias, este mês (em Brasília) e tudo. */
export const PERIODOS_DO_FUNIL_UNICO = ['7', '30', 'mes', 'tudo'] as const
export type PeriodoDoFunilUnico = (typeof PERIODOS_DO_FUNIL_UNICO)[number]
export const PERIODO_PADRAO_DO_FUNIL_UNICO: PeriodoDoFunilUnico = '30'

export const NOME_DO_PERIODO_DO_FUNIL_UNICO: Record<PeriodoDoFunilUnico, string> = {
  '7': '7 dias',
  '30': '30 dias',
  mes: 'Este mês',
  tudo: 'Tudo',
}

/** O período pedido na URL, ou o padrão quando vier vazio ou desconhecido. */
export function periodoDoFunilUnico(valor: unknown): PeriodoDoFunilUnico {
  const texto = Array.isArray(valor) ? valor[0] : valor
  return (PERIODOS_DO_FUNIL_UNICO as readonly unknown[]).includes(texto)
    ? (texto as PeriodoDoFunilUnico)
    : PERIODO_PADRAO_DO_FUNIL_UNICO
}

/** Início do período (cadastro a partir de), ou `null` para todas as contas. */
export function inicioDoPeriodoDoFunilUnico(
  periodo: PeriodoDoFunilUnico,
  agora: Instante,
): Instante | null {
  if (periodo === 'tudo') return null
  if (periodo === 'mes') return mesEmBrasilia(agora).inicio
  return agora - Number(periodo) * DIA_MS
}

export interface PassoNoFunilUnico {
  passo: PassoDoFunilUnico
  nome: string
  /** Contas que chegaram a este passo (e passaram por todos os anteriores). */
  contas: number
  /** Contas que pararam entre o passo anterior e este. */
  perdidas: number
  /** Fração do passo anterior que parou antes deste (0 a 1); `null` no primeiro ou sem base. */
  queda: number | null
}

export interface FunilUnico {
  periodo: PeriodoDoFunilUnico
  passos: PassoNoFunilUnico[]
  /** O passo com a maior queda em %, empate pelo que perdeu mais; `null` se ninguém caiu. */
  maiorQueda: PassoDoFunilUnico | null
  /** De cada 100 cadastros, quantos chegam à 1ª resposta (arredondado); `null` sem cadastro. */
  deCada100: number | null
}

/** Monta o funil a partir das contagens de cada passo, na ordem. Função pura. */
export function analisarFunilUnico(
  periodo: PeriodoDoFunilUnico,
  contagens: Record<PassoDoFunilUnico, number>,
): FunilUnico {
  const passos = PASSOS_DO_FUNIL_UNICO.map((passo, i): PassoNoFunilUnico => {
    const contas = contagens[passo]
    const anterior = i === 0 ? null : contagens[PASSOS_DO_FUNIL_UNICO[i - 1]!]
    const perdidas = anterior === null ? 0 : Math.max(anterior - contas, 0)
    return {
      passo,
      nome: NOME_DO_PASSO_DO_FUNIL_UNICO[passo],
      contas,
      perdidas,
      queda: anterior !== null && anterior > 0 ? perdidas / anterior : null,
    }
  })
  let maior: PassoNoFunilUnico | null = null
  for (const atual of passos) {
    if (atual.queda === null || atual.perdidas === 0) continue
    if (
      !maior ||
      atual.queda > (maior.queda ?? 0) ||
      (atual.queda === maior.queda && atual.perdidas > maior.perdidas)
    ) {
      maior = atual
    }
  }
  const cadastros = contagens.cadastro
  return {
    periodo,
    passos,
    maiorQueda: maior?.passo ?? null,
    deCada100: cadastros > 0 ? Math.round((contagens.primeira_resposta / cadastros) * 100) : null,
  }
}

/**
 * O funil das contas de cliente (sem a do fundador e sem as de teste) cadastradas no período. Cada
 * passo conta só quem passou por todos os anteriores, como no funil do onboarding.
 */
export async function funilUnico(
  d1: D1Database,
  periodo: PeriodoDoFunilUnico,
  agora: Instante,
): Promise<FunilUnico> {
  const desde = inicioDoPeriodoDoFunilUnico(periodo, agora)
  const campos = Object.fromEntries(
    PASSOS_DO_FUNIL_UNICO.map((passo, i) => {
      const marcas = PASSOS_DO_FUNIL_UNICO.slice(0, i + 1)
        .map((anterior) => `(${MARCA_DO_PASSO_DO_FUNIL_UNICO[anterior]})`)
        .join(' and ')
      return [passo, sql<number>`coalesce(sum(case when ${sql.raw(marcas)} then 1 else 0 end), 0)`]
    }),
  ) as Record<PassoDoFunilUnico, SQL<number>>
  const [linha] = await entreContas(d1, MOTIVO).selecionarCampos(
    campos,
    contas,
    and(
      sql`${contas.papel} <> 'fundador'`,
      sql`${contas.teste} = 0`,
      desde === null ? undefined : gte(contas.criadoEm, desde),
    ),
  )
  const contagens = Object.fromEntries(
    PASSOS_DO_FUNIL_UNICO.map((passo) => [passo, Number(linha?.[passo] ?? 0)]),
  ) as Record<PassoDoFunilUnico, number>
  return analisarFunilUnico(periodo, contagens)
}
