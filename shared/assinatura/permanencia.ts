// Oferta de permanência no cancelamento (decisão do fundador, 25/11/2026; docs/prd.md,
// seção 6). A janela de cancelamento mostra o que a pessoa perde e uma alternativa conforme o
// motivo; para "Ficou caro para mim", 30% de desconto nas 2 próximas mensalidades, uma vez por
// conta. Regras puras: quem grava é `shared/db/repos/permanencia`.
import type { MotivoDeSaida } from '../contratos/assinatura'
import { DIA_MS, type Instante } from '../contratos/tempo'
import type { DadosDaAssinatura } from './estados'
import { PRECO_CENTAVOS, comTetoDoPrecoVigente, somarUmMes } from './plano'
import { comTetoDoPrecoDoPlano } from './planos'

/** Desconto da oferta de permanência, em %. */
export const PERCENTUAL_DA_PERMANENCIA = 30
/** Quantas mensalidades levam o desconto. */
export const PARCELAS_DA_PERMANENCIA = 2
/**
 * Folga depois da última mensalidade com desconto: cobre a nova tentativa do cartão e o Pix que
 * chega atrasado. Passado o prazo, as parcelas que sobraram não valem mais.
 */
export const FOLGA_DA_PERMANENCIA_MS = 10 * DIA_MS
/** Prazo prometido ao cliente para a devolução do desconto no Pix Automático. */
export const DIAS_UTEIS_PARA_DEVOLVER = 2

/** O que a janela oferece no lugar do cancelamento, conforme o motivo. */
export type AlternativaAoCancelamento =
  | 'desconto' // "Ficou caro para mim", com a conta podendo receber a oferta
  | 'fundador' // "Poucos clientes responderam": falar com o fundador e revisar a oferta
  | 'suporte' // "Achei difícil de usar": suporte pelo WhatsApp e guias
  | 'trocar_numero' // "Problema com o meu WhatsApp"
  | 'pausar' // "Não tenho tempo para atender agora": pausar as campanhas
  | 'nenhuma'

export function alternativaDoMotivo(
  motivo: MotivoDeSaida | null | undefined,
  podeReceberDesconto: boolean,
): AlternativaAoCancelamento {
  switch (motivo) {
    case 'preco':
      return podeReceberDesconto ? 'desconto' : 'nenhuma'
    case 'poucas_respostas':
      return 'fundador'
    case 'dificil_de_usar':
      return 'suporte'
    case 'problema_no_whatsapp':
      return 'trocar_numero'
    case 'sem_tempo':
      return 'pausar'
    default:
      return 'nenhuma'
  }
}

/** O que decide se a conta pode receber a oferta agora. */
export interface ContaParaPermanencia {
  papel: 'cliente' | 'fundador' | null
  assinatura: Pick<
    DadosDaAssinatura,
    'estado' | 'meio' | 'ciclo' | 'plano' | 'precoCentavos' | 'canceladaEm'
  > | null
  /** Garantia de 7 dias ainda valendo. */
  emGarantia: boolean
  /** Trial dado pelo fundador ainda valendo. */
  emTrial: boolean
  /** A conta já aceitou ou já recusou a oferta alguma vez. */
  jaTeveOferta: boolean
}

/**
 * Pode receber os 30%: cliente com assinatura ativa e não cancelada, no cartão ou no Pix
 * Automático, pagando o preço único de R$ 97 (o R$ 147 que ficou gravado em assinaturas antigas
 * conta como R$ 97, pelo teto do preço vigente; quem já paga com desconto, como o da Black Friday
 * ou o da recuperação, fica de fora), fora da garantia de 7 dias e do trial, e que nunca teve a
 * oferta.
 */
export function podeReceberOfertaDePermanencia(conta: ContaParaPermanencia): boolean {
  const a = conta.assinatura
  return (
    conta.papel === 'cliente' &&
    a !== null &&
    a.estado === 'ativa' &&
    a.canceladaEm === null &&
    (a.meio === 'cartao' || a.meio === 'pix_automatico') &&
    // O Completo (seção 20) fica de fora: a oferta é de 30% sobre o preço único do Essencial. O
    // teto é o do plano (no Completo mensal, a tabela dele; seção 21).
    (a.plano ?? 'essencial') === 'essencial' &&
    // No anual o teto não vale: o preço do ano nunca é o preço único, então o anual fica de fora.
    comTetoDoPrecoDoPlano(a.precoCentavos, a.ciclo, a.plano) === PRECO_CENTAVOS &&
    !conta.emGarantia &&
    !conta.emTrial &&
    !conta.jaTeveOferta
  )
}

/** Desconto de cada mensalidade, em centavos (arredondado para o centavo mais próximo). */
export function valorDoDescontoDePermanencia(precoCentavos: number): number {
  return Math.round((comTetoDoPrecoVigente(precoCentavos) * PERCENTUAL_DA_PERMANENCIA) / 100)
}

/**
 * Até quando as mensalidades com desconto valem: a última é cobrada um mês depois do fim do
 * período pago, mais a folga.
 */
export function permanenciaValidaAte(periodoAte: Instante): Instante {
  let ate = periodoAte
  for (let parcela = 1; parcela < PARCELAS_DA_PERMANENCIA; parcela++) ate = somarUmMes(ate)
  return ate + FOLGA_DA_PERMANENCIA_MS
}

/** Dias das mensalidades com desconto, a partir do fim do período pago na aceitação. */
export function diasDasParcelasComDesconto(periodoAte: Instante): Instante[] {
  const dias: Instante[] = []
  let dia = periodoAte
  for (let parcela = 0; parcela < PARCELAS_DA_PERMANENCIA; parcela++) {
    dias.push(dia)
    dia = somarUmMes(dia)
  }
  return dias
}

/**
 * A renovação com o desconto de permanência (ou outra regra que tire do valor da renovação) nunca
 * fica negativa nem abaixo do mínimo de uma cobrança (R$ 1,00).
 */
export const VALOR_MINIMO_DA_RENOVACAO_CENTAVOS = 100

export function valorDaRenovacaoComDesconto(
  precoCentavos: number,
  descontoCentavos: number,
): number {
  return Math.max(precoCentavos - Math.max(descontoCentavos, 0), VALOR_MINIMO_DA_RENOVACAO_CENTAVOS)
}
