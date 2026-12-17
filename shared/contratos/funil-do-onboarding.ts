// Funil do onboarding no painel administrativo (decisão do fundador, 25/11/2026): quantas contas
// chegaram a cada passo, na ordem da tela, e quanto cai de um passo para o outro. Só tipos, nomes e
// a conta das quedas (função pura); a contagem é do repositório do painel (`repos/admin`).
import { DIA_MS, type Instante } from './tempo'

/**
 * Os passos, na ordem do onboarding de 25/11/2026: termos, perguntas, perfil, estilos, prévia,
 * assinatura (chegou ao pagamento e pagou), conexão do número e contato. Desde o começo em conversa
 * (#595) o número vem antes do contato; quem fez o contato antes (fluxo de 25/11) conta igual, porque
 * cada passo exige os anteriores feitos, em qualquer ordem.
 */
export const PASSOS_DO_FUNIL_DO_ONBOARDING = [
  'cadastro',
  'termos',
  'perguntas',
  'perfil',
  'estilos',
  'previa',
  'pagamento',
  'pagou',
  'conexao',
  'contato',
] as const
export type PassoDoFunilDoOnboarding = (typeof PASSOS_DO_FUNIL_DO_ONBOARDING)[number]

export const NOME_DO_PASSO_DO_FUNIL: Record<PassoDoFunilDoOnboarding, string> = {
  cadastro: 'Cadastro',
  termos: 'Aceitou os termos',
  perguntas: 'Respondeu as perguntas',
  perfil: 'Confirmou o perfil',
  estilos: 'Escolheu o estilo',
  previa: 'Viu a prévia',
  pagamento: 'Chegou ao pagamento',
  pagou: 'Pagou',
  conexao: 'Conectou o número',
  contato: 'Escolheu dias e horário',
}

/** Período de cadastro das contas contadas. */
export const PERIODOS_DO_FUNIL = ['7', '30', 'tudo'] as const
export type PeriodoDoFunil = (typeof PERIODOS_DO_FUNIL)[number]
export const PERIODO_PADRAO_DO_FUNIL: PeriodoDoFunil = '30'

export const NOME_DO_PERIODO_DO_FUNIL: Record<PeriodoDoFunil, string> = {
  '7': 'Últimos 7 dias',
  '30': 'Últimos 30 dias',
  tudo: 'Desde o início',
}

/** O período pedido na URL, ou o padrão quando vier vazio ou desconhecido. */
export function periodoDoFunil(valor: unknown): PeriodoDoFunil {
  const texto = Array.isArray(valor) ? valor[0] : valor
  return (PERIODOS_DO_FUNIL as readonly unknown[]).includes(texto)
    ? (texto as PeriodoDoFunil)
    : PERIODO_PADRAO_DO_FUNIL
}

/** Início do período (cadastro a partir de), ou `null` para todas as contas. */
export function inicioDoPeriodo(periodo: PeriodoDoFunil, agora: Instante): Instante | null {
  return periodo === 'tudo' ? null : agora - Number(periodo) * DIA_MS
}

export interface PassoNoFunil {
  passo: PassoDoFunilDoOnboarding
  nome: string
  /** Contas que chegaram a este passo (e passaram por todos os anteriores). */
  contas: number
  /** Fração do passo anterior que chegou aqui (0 a 1); `null` no primeiro ou sem ninguém antes. */
  doAnterior: number | null
  /** Contas que pararam entre o passo anterior e este. */
  perdidas: number
  /** Fração do passo anterior que parou antes deste (0 a 1); `null` como em `doAnterior`. */
  queda: number | null
}

export interface FunilDoOnboarding {
  periodo: PeriodoDoFunil
  passos: PassoNoFunil[]
  /**
   * O passo com a maior queda em porcentagem (empate: o que perdeu mais contas, depois o primeiro).
   * `null` se nenhum passo perdeu conta.
   */
  maiorQueda: PassoDoFunilDoOnboarding | null
}

/** Monta o funil a partir das contagens de cada passo, na ordem. Função pura. */
export function analisarFunil(
  periodo: PeriodoDoFunil,
  contagens: Record<PassoDoFunilDoOnboarding, number>,
): FunilDoOnboarding {
  const passos: PassoNoFunil[] = PASSOS_DO_FUNIL_DO_ONBOARDING.map((passo, i) => {
    const contas = contagens[passo]
    const anterior = i === 0 ? null : contagens[PASSOS_DO_FUNIL_DO_ONBOARDING[i - 1]]
    const temBase = anterior !== null && anterior > 0
    const perdidas = anterior === null ? 0 : Math.max(anterior - contas, 0)
    return {
      passo,
      nome: NOME_DO_PASSO_DO_FUNIL[passo],
      contas,
      doAnterior: temBase ? contas / anterior : null,
      perdidas,
      queda: temBase ? perdidas / anterior : null,
    }
  })
  let maior: PassoNoFunil | null = null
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
  return { periodo, passos, maiorQueda: maior?.passo ?? null }
}
