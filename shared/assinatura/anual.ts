// O plano anual (docs/prd.md, seção 17): preço, parcelas no cartão, selo de desconto
// e período de 12 meses. Funções puras; valor e total saem sempre daqui, nunca do navegador.
import {
  PARCELAS_DO_ANUAL,
  type CicloDaAssinatura,
  type ParcelasDoAnual,
} from '../contratos/assinatura'
import type { Instante } from '../contratos/tempo'

export { PARCELAS_DO_ANUAL, type ParcelasDoAnual }

/**
 * R$ 383,20 por ano, o Essencial anual "paga 8, leva 12" (seção 21; era R$ 342). Preço fixo: não
 * depende do mensal vigente nem da promoção do painel, e fica travado na assinatura (a renovação
 * cobra o gravado).
 */
export const PRECO_ANUAL_CENTAVOS = 38_320

/**
 * Taxa percentual da AbacatePay no cartão, por número de parcelas, na conta do fundador
 * (07/12/2026; seção 17). Os R$ 0,60 fixos por cobrança valem em todas e se anulam na conta de
 * `totalDoAnual`. Mudou no painel da AbacatePay, muda aqui.
 */
export const TAXAS_DO_CARTAO: Record<ParcelasDoAnual, number> = {
  1: 0.0542,
  2: 0.0692,
  3: 0.0791,
}

/** O valor é um número de parcelas aceito no anual (1, 2 ou 3)? */
export function ehParcelasDoAnual(x: unknown): x is ParcelasDoAnual {
  return PARCELAS_DO_ANUAL.some((p) => p === x)
}

/**
 * Total cobrado no cartão em `parcelas` vezes. Em 1x, o preço. Em 2x e 3x, só o acréscimo da taxa
 * do parcelado acima da do à vista, para o PJ Closer receber o mesmo líquido do 1x (arredondado para
 * cima, em centavos): 1x 38320, 2x 38938, 3x 39357.
 */
export function totalDoAnual(
  parcelas: ParcelasDoAnual,
  precoCentavos: number = PRECO_ANUAL_CENTAVOS,
): number {
  if (parcelas === 1) return precoCentavos
  // Arredonda antes do teto: sem isso, um erro de ponto flutuante pode subir um centavo a mais.
  const exato = (precoCentavos * (1 - TAXAS_DO_CARTAO[1])) / (1 - TAXAS_DO_CARTAO[parcelas])
  return Math.ceil(Number(exato.toFixed(6)))
}

/** Valor de cada parcela, arredondado para cima (2x 19469, 3x 13119). */
export function valorDaParcela(totalCentavos: number, parcelas: ParcelasDoAnual): number {
  return Math.ceil(totalCentavos / parcelas)
}

/**
 * Selo do anual: desconto sobre 12 mensalidades do mensal vigente, em percentual inteiro
 * arredondado para baixo, nunca negativo (R$ 97 → 67%, R$ 67,99 → 53%, R$ 47,90 → 33%).
 */
export function descontoDoAnual(
  mensalCentavos: number,
  anualCentavos: number = PRECO_ANUAL_CENTAVOS,
): number {
  if (mensalCentavos <= 0) return 0
  const percentual = Math.floor(
    Number(((1 - anualCentavos / (12 * mensalCentavos)) * 100).toFixed(6)),
  )
  return Math.max(0, percentual)
}

/** O preço riscado do anual: 12 vezes o mensal vigente. */
export function precoRiscadoDoAnual(mensalCentavos: number): number {
  return 12 * mensalCentavos
}

/** Preço de reserva de cada ciclo: o mensal vem de quem chama; o anual é sempre o fixo. */
export function precoDoCiclo(ciclo: CicloDaAssinatura, mensalCentavos: number): number {
  return ciclo === 'anual' ? PRECO_ANUAL_CENTAVOS : mensalCentavos
}

/**
 * O mesmo dia e horário (UTC) 12 meses depois. Sem esse dia no ano seguinte (29 de fevereiro),
 * vale o último dia do mês (28 de fevereiro). Mesmo estilo de `somarUmMes`.
 */
export function somarUmAno(instante: Instante): Instante {
  const data = new Date(instante)
  const dia = data.getUTCDate()
  const alvo = new Date(instante)
  alvo.setUTCDate(1)
  alvo.setUTCFullYear(alvo.getUTCFullYear() + 1)
  const ultimoDia = new Date(
    Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0),
  ).getUTCDate()
  alvo.setUTCDate(Math.min(dia, ultimoDia))
  return alvo.getTime()
}
