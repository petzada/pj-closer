// Os planos como o `/assinar` e a Conta os mostram: nome, itens e o preço de cada cartão.
// TODO(E9): dublê herdado da base da M0.1. Os planos da fase A são vendidos pelo checkout do fim do
// onboarding (E9.1); aqui ficam os dois planos genéricos herdados (Essencial = `inicial`, Completo =
// `crescimento`, ver `PLANOS_DA_TROCA_HERDADA`) com os preços de `shared/assinatura/planos.ts`.
// Funções puras, iguais no servidor e no navegador.
import { formatarDiaEHora } from '@/app/api/assinatura/_lib/visao'
import { formatarReais } from '@shared/agente/regras'
import { totalDoAnual } from '@shared/assinatura/anual'
import type { PlanoDaAssinatura, PlanoDaTrocaHerdada } from '@shared/assinatura/planos'
import type { CicloDaAssinatura, ParcelasDoAnual } from '@shared/contratos/assinatura'
import { PAGINAS_POR_BUSCA } from '@shared/contratos/busca'
import { COTA_MENSAL_DA_RECEITA } from '@shared/contratos/receita'
import { MAXIMO_DE_ADICIONAIS, PRECO_DO_ADICIONAL_CENTAVOS } from '@shared/contratos/vendedor'
import { CHAMADAS_POR_MES, cotaDoPlano } from '@shared/cotas/busca'

/** A ordem dos cartões no `/assinar`: o Completo vem primeiro e abre marcado. */
export const ORDEM_DOS_PLANOS = ['crescimento', 'inicial'] as const satisfies PlanoDaTrocaHerdada[]
export const PLANO_QUE_ABRE_MARCADO: PlanoDaTrocaHerdada = 'crescimento'

/**
 * O plano que abre marcado no `/assinar`: quem volta vê o que tinha; com a oferta de recuperação
 * valendo (só no Essencial mensal), o Essencial, onde está o desconto; senão `PLANO_QUE_ABRE_MARCADO`.
 */
export function planoQueAbreMarcadoNoAssinar(c: {
  planoDeQuemVolta: PlanoDaAssinatura | null
  comRecuperacao: boolean
}): PlanoDaTrocaHerdada {
  // O Escala não está nos cartões herdados: quem volta dele vê o plano que abre marcado.
  if (c.planoDeQuemVolta && c.planoDeQuemVolta !== 'escala') return c.planoDeQuemVolta
  if (c.comRecuperacao) return 'inicial'
  return PLANO_QUE_ABRE_MARCADO
}

/** Um item da lista do cartão. */
export interface ItemDoPlano {
  texto: string
  /** Sai em negrito no cartão. */
  forte?: boolean
  /** Fala das buscas de empresas novas: só aparece com a chave `receita_ligada`. */
  receita?: boolean
}

/** Buscas no Google por mês do plano (as chamadas da cota divididas pelas páginas de cada busca). */
const buscasDoGoogleNoPlano = (plano: PlanoDaAssinatura): number =>
  Math.round(cotaDoPlano(CHAMADAS_POR_MES, plano) / PAGINAS_POR_BUSCA)

/** Buscas de empresas novas (Receita) por mês do plano. */
const buscasDaReceitaNoPlano = (plano: PlanoDaAssinatura): number =>
  cotaDoPlano(COTA_MENSAL_DA_RECEITA, plano)

/** Nome e o que cada plano tem, como nos cartões. TODO(E9.1): textos do PJ Closer. */
export const PLANOS_NA_VITRINE: Record<
  PlanoDaTrocaHerdada,
  { nome: string; selo: string | null; itens: readonly ItemDoPlano[] }
> = {
  crescimento: {
    nome: 'Completo',
    selo: 'Recomendado',
    itens: [
      { texto: 'Tudo do Essencial +' },
      { texto: `${buscasDoGoogleNoPlano('crescimento')} buscas no Google por mês` },
      {
        texto: `${buscasDaReceitaNoPlano('crescimento')} buscas de empresas novas na base da Receita`,
        receita: true,
      },
      { texto: 'Suporte prioritário' },
    ],
  },
  inicial: {
    nome: 'Essencial',
    selo: null,
    itens: [
      { texto: 'O PJ Closer busca empresas, puxa conversa e responde por você' },
      { texto: '1 vendedor no seu WhatsApp' },
      { texto: `${buscasDoGoogleNoPlano('inicial')} buscas no Google por mês` },
      {
        texto: `${buscasDaReceitaNoPlano('inicial')} buscas de empresas novas na base da Receita`,
        receita: true,
      },
    ],
  },
}

/** O preço como o cartão de plano o mostra. */
export interface PrecoNoCartao {
  /** "R$ 47,90". */
  preco: string
  /** "por mês" ou "por ano". */
  por?: string
  /** O preço riscado, quando a oferta de recuperação vale. */
  riscado?: string
  /** A linha sob o preço: o equivalente por mês ou a oferta. */
  sob?: string
}

/** Os textos da escolha do `/assinar` com os dois planos. */
export const TEXTOS_DO_ASSINAR = {
  nota: 'Cancele quando quiser, direto na Conta.',
  garantia: '7 dias de garantia.',
  voltar: { titulo: 'Volte a assinar', frase: 'Suas campanhas e conversas estão guardadas.' },
  anualSoNoCartao: 'O anual é só no cartão de crédito.',
} as const

/**
 * O que o servidor cobra desta conta num plano: quem monta é a página do `/assinar`, com a oferta
 * lida no servidor e as regras de `shared/assinatura`. Nada aqui é decidido no navegador.
 */
export interface PrecosDaConta {
  /** O preço de todo mês. */
  mensalCentavos: number
  /** O preço do ano, em 1x. */
  anualCentavos: number
  /**
   * A oferta de recuperação da conta que deu o preço mensal (só no Essencial): o preço cheio que
   * ela risca e até quando vale. Sem ela, ausente ou `null`.
   */
  desconto?: { cheioCentavos: number; validoAte: number } | null
}

/** O ano que a primeira cobrança no cartão cobra em 1x. O parcelado soma o acréscimo sobre ele. */
export function primeiroAnoNoCartao(precos: PrecosDaConta): number {
  return precos.anualCentavos
}

/** O total da primeira cobrança do anual no cartão em `parcelas` (`totalDoAnual`, o do servidor). */
export function totalDoAnualNoCartao(parcelas: ParcelasDoAnual, precos: PrecosDaConta): number {
  return totalDoAnual(parcelas, precos.anualCentavos)
}

/** "R$ 57" com espaço que não quebra, para o valor não se partir no meio de uma frase. */
const semQuebra = (centavos: number): string => formatarReais(centavos).replace(' ', ' ')

/** O que o cartão do plano mostra no `/assinar`: os preços da conta, e não os de tabela. */
export function precoDaContaNoCartao(
  ciclo: CicloDaAssinatura,
  precos: PrecosDaConta,
): PrecoNoCartao {
  if (ciclo === 'anual') {
    return {
      preco: formatarReais(precos.anualCentavos),
      por: 'por ano',
      sob: `Equivale a ${semQuebra(Math.round(precos.anualCentavos / 12))} por mês.`,
    }
  }
  const preco = formatarReais(precos.mensalCentavos)
  if (precos.desconto) {
    return {
      preco,
      por: 'por mês',
      riscado: formatarReais(precos.desconto.cheioCentavos),
      sob: `Oferta da sua conta até ${formatarDiaEHora(precos.desconto.validoAte)}.`,
    }
  }
  return { preco, por: 'por mês' }
}

/**
 * Anúncio do vendedor adicional. Só aparece com a chave `vendedores_adicionais` diferente de
 * `desligado` (lida no servidor pela página do `/assinar`).
 */
export const VENDEDOR_ADICIONAL = {
  gancho: 'Quer vender um segundo serviço, com outra abordagem, sem misturar com o primeiro?',
  texto: `Quem assina pode contratar até ${MAXIMO_DE_ADICIONAIS} vendedores a mais, por ${formatarReais(PRECO_DO_ADICIONAL_CENTAVOS)} por mês cada. Cada vendedor tem o próprio número de WhatsApp, a própria oferta e as próprias campanhas, e uma empresa conversa com um vendedor só.`,
} as const
