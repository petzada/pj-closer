// Prioridade simples do lead: um sinal só, sem score (o score de 0 a 90 saiu do escopo).
//
// Ordem por porte (decisão do fundador, 08/12/2026, `docs/prd.md`, tema 2,
// item 2): a ordem só pelo volume de avaliações punha as empresas grandes na frente. Agora vêm
// primeiro as da faixa do meio (de 5 a 300 avaliações, das mais avaliadas para as menos), depois as
// com menos de 5 (das mais avaliadas para as menos) e por último as com mais de 300 (das menos
// avaliadas para as mais: o porte maior fica no fim). A classificação de site continua gravada no
// lead, mas só como contexto para a IA, sem mexer na ordem.
//
// Onde a ordem vale:
// - Listas da busca (`shared/db/repos/leads/leads.ts`): calculada no SQL a partir de
//   `leads.avaliacoes` (`posicaoPorPorteNoSql`), então vale para todo lead, novo ou antigo, sem
//   depender do que está gravado em `leads.prioridade`.
// - Fila de envio (`shared/db/repos/campanhas/`, `desc(leads.prioridade)`): o lead novo grava
//   `calcularPrioridade` na busca; a migration 0062 recalculou, pela mesma fórmula, a prioridade
//   dos leads do Google ainda não abordados (os únicos que ainda podem entrar na fila como
//   abordagem). O lead já abordado fica com o valor antigo, que não decide mais nada.
// - Leads da Receita não têm avaliações (todas 0): entre eles, a prioridade gravada na busca (a
//   ordem da própria busca da Receita) continua decidindo.

/** Faixa do meio, que vem primeiro: de `MINIMO_DA_FAIXA_DO_MEIO` a `MAXIMO_DA_FAIXA_DO_MEIO` avaliações. */
export const MINIMO_DA_FAIXA_DO_MEIO = 5
export const MAXIMO_DA_FAIXA_DO_MEIO = 300

/** Faixas na ordem em que saem. */
export const FAIXAS_DE_PORTE = ['meio', 'poucas_avaliacoes', 'muitas_avaliacoes'] as const
export type FaixaDePorte = (typeof FAIXAS_DE_PORTE)[number]

export const TETO_DE_AVALIACOES = 999_999
/** Distância entre as faixas em `leads.prioridade`: cabe qualquer número de avaliações até o teto. */
export const DEGRAU_DA_FAIXA = TETO_DE_AVALIACOES + 1

function avaliacoesValidas(avaliacoes: number): number {
  return Math.min(Math.max(0, Math.floor(avaliacoes)), TETO_DE_AVALIACOES)
}

export function faixaDePorte(avaliacoes: number): FaixaDePorte {
  const n = avaliacoesValidas(avaliacoes)
  if (n < MINIMO_DA_FAIXA_DO_MEIO) return 'poucas_avaliacoes'
  if (n > MAXIMO_DA_FAIXA_DO_MEIO) return 'muitas_avaliacoes'
  return 'meio'
}

/**
 * Maior vem primeiro (`leads.prioridade`). Faixa do meio: `2 × degrau + avaliações`; menos de 5:
 * `degrau + avaliações`; mais de 300: `teto − avaliações` (as menos avaliadas antes).
 */
export function calcularPrioridade(sinais: { avaliacoes: number }): number {
  const n = avaliacoesValidas(sinais.avaliacoes)
  switch (faixaDePorte(n)) {
    case 'meio':
      return 2 * DEGRAU_DA_FAIXA + n
    case 'poucas_avaliacoes':
      return DEGRAU_DA_FAIXA + n
    case 'muitas_avaliacoes':
      return TETO_DE_AVALIACOES - n
  }
}

/**
 * A mesma conta de `calcularPrioridade`, em SQL, sobre a coluna de avaliações informada (texto SQL
 * já qualificado, ex.: `"leads"."avaliacoes"`). Usada nas ordenações e na migration 0062; o teste
 * de `leads.ts` confere que as duas dão a mesma ordem.
 */
export function posicaoPorPorteNoSql(coluna: string): string {
  const n = `min(max(${coluna}, 0), ${TETO_DE_AVALIACOES})`
  return (
    `(case when ${n} < ${MINIMO_DA_FAIXA_DO_MEIO} then ${DEGRAU_DA_FAIXA} + ${n}` +
    ` when ${n} > ${MAXIMO_DA_FAIXA_DO_MEIO} then ${TETO_DE_AVALIACOES} - ${n}` +
    ` else ${2 * DEGRAU_DA_FAIXA} + ${n} end)`
  )
}
