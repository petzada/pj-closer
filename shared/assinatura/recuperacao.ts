// Recuperação de quem criou a conta e não assinou (docs/prd.md, seção da recuperação).
// Regras puras: prazos, percentuais e o preço com desconto. Quem grava é
// `shared/db/repos/recuperacao`; quem dispara é o módulo `recuperacao` do motor.
//
// Linha do tempo de uma conta que nunca pagou (seção 21, decisão do fundador de 11/12/2026):
//   30 min depois do login   a oferta, única: 10%, válida por 48 h (e-mail na hora, lembrete 6 h
//                            antes do fim)
//   depois disso             preço normal, sem nova oferta
// Com a chave `planos` ligada, o desconto é sobre o Essencial mensal (R$ 47,90: R$ 43,11 com 10%),
// só no Essencial mensal (o Completo e o anual não levam desconto nenhum), e fica travado enquanto a
// assinatura for mantida. Desligada, sobre o preço único (R$ 97).
//
// As ofertas de 20% e 25% (seção 20) não abrem mais. As que já estavam abertas (48 h) valem pelo
// preço prometido no e-mail, calculado sobre o Essencial da época (R$ 67,99: R$ 54,39 e R$ 50,99),
// com o teto do Essencial de hoje: como a tabela nova é menor, quem tem uma delas paga R$ 47,90.
import { HORA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'
import { PRECO_ANTERIOR_CENTAVOS, PRECO_CENTAVOS } from './plano'
import { PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS } from './planos'

/** Tempo entre o login (a criação da conta) e a primeira oferta. */
export const ESPERA_DA_RECUPERACAO_MS = 30 * MINUTO_MS
/** Quanto tempo cada oferta vale. */
export const VALIDADE_DA_OFERTA_MS = 48 * HORA_MS
/** O lembrete sai este tempo antes do fim da oferta. */
export const LEMBRETE_ANTES_DO_FIM_MS = 6 * HORA_MS
/**
 * Tempo entre o fim da primeira oferta e a segunda (seção 20). Desde 11/12/2026 não há segunda
 * oferta; fica para as consultas das contas que já receberam a primeira.
 */
export const ESPERA_DA_SEGUNDA_OFERTA_MS = 24 * HORA_MS

/**
 * As ofertas, na ordem: uma só, de 10% (seção 21). A última é a última mesmo: depois dela a conta
 * não recebe mais nada.
 */
export const OFERTAS_DE_RECUPERACAO = [{ numero: 1, percentual: 10 }] as const
export type NumeroDaOferta = 1 | 2

/**
 * Percentuais das ofertas de antes de 11/12/2026 (20% na primeira, 25% na segunda), que ainda podem
 * estar gravados em ofertas abertas. Valem sobre a base da época (`BASE_DAS_OFERTAS_DE_ANTES_CENTAVOS`).
 */
export const PERCENTUAIS_DAS_OFERTAS_DE_ANTES = [20, 25] as const
/** O Essencial mensal da seção 20 (R$ 67,99), base do preço prometido nas ofertas de antes. */
export const BASE_DAS_OFERTAS_DE_ANTES_CENTAVOS = 6_799

/** O percentual de uma oferta nova (`null` para um número que não abre mais, como a segunda). */
export function percentualDaOferta(numero: number): number | null {
  return OFERTAS_DE_RECUPERACAO.find((oferta) => oferta.numero === numero)?.percentual ?? null
}

/** É a última oferta? A primeira (e única) desde 11/12/2026, e a segunda das antigas. */
export function ehUltimaOferta(numero: number): boolean {
  return numero >= OFERTAS_DE_RECUPERACAO[OFERTAS_DE_RECUPERACAO.length - 1].numero
}

function ehPercentualDeAntes(percentual: number | null): boolean {
  return PERCENTUAIS_DAS_OFERTAS_DE_ANTES.some((p) => p === percentual)
}

/** Preço com o desconto, em centavos inteiros. Sem desconto (`0` ou `null`), o próprio preço. */
export function precoComDesconto(precoCentavos: number, percentual: number | null): number {
  if (!percentual || percentual <= 0) return precoCentavos
  return Math.round((precoCentavos * (100 - Math.min(percentual, 100))) / 100)
}

/**
 * O preço sobre o qual a oferta desconta: o preço único (R$ 97) com a chave `planos` desligada; o
 * Essencial mensal (R$ 47,90) com ela ligada. As ofertas de antes (20% e 25%) descontam sobre o
 * Essencial da época (R$ 67,99), que é o preço prometido no e-mail delas.
 */
export function baseDaOferta(doisPlanos: boolean, percentual: number | null = null): number {
  if (!doisPlanos) return PRECO_CENTAVOS
  return ehPercentualDeAntes(percentual)
    ? BASE_DAS_OFERTAS_DE_ANTES_CENTAVOS
    : PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS
}

/**
 * Preço de quem ainda não pagou: o preço único (com a chave `planos`, o Essencial mensal), com o
 * desconto da oferta que vale (`Math.round`: 10% de R$ 47,90 dá R$ 43,11). Com a chave ligada,
 * quem cobra ainda passa pelo teto do Essencial (`precoDoPlano`): a oferta de antes (R$ 54,39 ou
 * R$ 50,99) sai pelos R$ 47,90 da tabela.
 */
export function precoDaPrimeiraAssinatura(percentual: number | null, doisPlanos = false): number {
  return precoComDesconto(baseDaOferta(doisPlanos, percentual), percentual)
}

/**
 * O percentual de desconto embutido num preço gravado (`null` se é o preço sem desconto ou um valor
 * que nenhuma oferta explica). Serve para saber de qual oferta veio um pagamento. Reconhece a
 * oferta de 10% (sobre o preço único e sobre o Essencial mensal) e as de antes, de 20% e 25% (sobre
 * o preço único, o Essencial de R$ 67,99 e o preço cheio antigo de R$ 147).
 */
export function percentualNoPreco(precoCentavos: number): number | null {
  const casos: [number, readonly number[]][] = [
    ...OFERTAS_DE_RECUPERACAO.map(
      ({ percentual }) =>
        [percentual, [PRECO_CENTAVOS, PRECO_DO_ESSENCIAL_MENSAL_CENTAVOS]] as [number, number[]],
    ),
    ...PERCENTUAIS_DAS_OFERTAS_DE_ANTES.map(
      (percentual) =>
        [
          percentual,
          [PRECO_CENTAVOS, BASE_DAS_OFERTAS_DE_ANTES_CENTAVOS, PRECO_ANTERIOR_CENTAVOS],
        ] as [number, number[]],
    ),
  ]
  for (const [percentual, bases] of casos) {
    for (const base of bases) {
      if (precoComDesconto(base, percentual) === precoCentavos) return percentual
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Lembrete de onboarding (decisão do fundador, 16/11/2026)
//
// Quem parou antes de chegar à assinatura (etapas `aceite` e `entrevista`) não recebe desconto: ainda
// não viu valor nenhum, e desconto não resolve isso. Recebe até dois lembretes, sem desconto, dizendo
// o que falta, com o link para continuar de onde parou:
//   1 hora parado        1º lembrete
//   24 horas parado      2º e último (pelo menos 20 horas depois do primeiro)
// "Parado" conta da última gravação na conta ou no perfil de oferta. Contas criadas há mais de 14
// dias ficam de fora. A oferta de desconto só abre depois que a conta passa dessas etapas.
// ---------------------------------------------------------------------------------------------

/** Etapas do onboarding que recebem lembrete, e não oferta. */
export const ETAPAS_DO_LEMBRETE_DE_ONBOARDING = ['aceite', 'entrevista'] as const

/** Tempo parado antes de cada lembrete (o índice 0 é o primeiro). */
export const ESPERAS_DO_LEMBRETE_DE_ONBOARDING_MS = [1 * HORA_MS, 24 * HORA_MS] as const
export type NumeroDoLembreteDeOnboarding = 1 | 2

/** O segundo lembrete nunca sai menos que isto depois do primeiro. */
export const INTERVALO_ENTRE_LEMBRETES_DE_ONBOARDING_MS = 20 * HORA_MS

/** Conta criada há mais que isto não recebe lembrete de onboarding. */
export const IDADE_MAXIMA_PARA_LEMBRETE_DE_ONBOARDING_MS = 14 * 24 * HORA_MS

/**
 * Idade máxima para abrir uma oferta de recuperação: conta criada (1ª oferta) ou 1ª oferta vencida
 * (2ª) há mais que isto fica de fora. É a mesma janela natural dos lembretes de onboarding: passado
 * isso, a campanha já não fala com a conta. Sem ela, voltar a abrir as ofertas (depois de a chave
 * `planos` tê-las segurado até o recálculo sobre o Essencial, 09/12/2026, ou de a campanha ficar
 * desligada) abriria de uma vez as ofertas de todas as contas acumuladas nesse tempo.
 */
export const IDADE_MAXIMA_PARA_OFERTA_MS = IDADE_MAXIMA_PARA_LEMBRETE_DE_ONBOARDING_MS

/** Chave do lembrete na fila de e-mails: um por número, por conta. */
export function chaveDoLembreteDeOnboarding(numero: NumeroDoLembreteDeOnboarding): string {
  return `onboarding:lembrete:${numero}`
}

export function lembreteDaOfertaEm(validaAte: Instante): Instante {
  return validaAte - LEMBRETE_ANTES_DO_FIM_MS
}

// ---------------------------------------------------------------------------------------------
// Recuperação em 1 hora (entrega 4.7, 26/11/2026)
//
// Quem abriu o `/assinar` e saiu sem pagar recebe um e-mail entre 30 e 60 minutos depois do último
// passo na tela, uma vez por conta, citando o que já está pronto (as empresas da prévia). O
// desconto é o que já vale para a conta (a oferta de 10% aberta); nenhum desconto novo. Na
// Black Friday quem cuida é a recuperação de 70%, e este e-mail não sai.
// ---------------------------------------------------------------------------------------------

/** O e-mail sai a partir deste tempo depois do último passo no `/assinar`... */
export const ESPERA_DO_EMAIL_DO_CHECKOUT_MS = 30 * MINUTO_MS
/** ...e não sai mais depois deste (a pessoa pode ter seguido em frente por outro caminho). */
export const PRAZO_DO_EMAIL_DO_CHECKOUT_MS = 60 * MINUTO_MS
export const CHAVE_DO_EMAIL_DO_CHECKOUT = 'checkout:1'
