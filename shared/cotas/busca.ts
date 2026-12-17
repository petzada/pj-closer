// Cota mensal de busca: regras puras (sem banco). A leitura do uso do mês fica em `uso.ts`.
//
// O Google cobra por chamada ao Text Search, e cada busca faz de 1 a 3 chamadas (uma por página de
// 20 resultados). Por isso a cota conta chamadas (`buscas.chamadas_ao_maps`), não buscas. Decisão
// do fundador (18/11/2026): 300 chamadas por mês por conta, umas 100 buscas (a média medida é de
// 2,8 chamadas por busca), o que a página de assinatura promete (`docs/prd.md`,
// seção 6). Para trocar o número, mude a constante e o texto de `src/app/assinar/assinar.tsx`.
//
// O mês é o calendário de Brasília (UTC-3 o ano todo): a cota renova à meia-noite do dia 1º.
// A conta do fundador não tem cota.
import { capacidadesDoPlano } from '../assinatura/planos'
import type { PlanoDaAssinatura } from '../contratos/assinatura'
import { PAGINAS_POR_BUSCA } from '../contratos/busca'
import type { PapelDaConta } from '../contratos/conta'
import { HORA_MS, type Instante } from '../contratos/tempo'

/** Chamadas ao Google Maps por mês, por conta. */
export const CHAMADAS_POR_MES = 300

/**
 * Chamadas que cada vendedor adicional em vigor no mês soma à cota da conta: 30 buscas (seção 16,
 * "Cota de buscas única da conta"). A cota continua sendo da conta, usada por todos os vendedores.
 */
export const CHAMADAS_POR_ADICIONAL = 90

/**
 * Cota da assinatura no plano (seção 20): o Completo tem o triplo das buscas, no Google Maps e nas
 * Recém-abertas (`multiplicadorDeBusca`). Multiplica só a parte da assinatura: o que os vendedores
 * adicionais somam (`CHAMADAS_POR_ADICIONAL`, `BUSCAS_DA_RECEITA_POR_ADICIONAL`) fica igual.
 */
export function cotaDoPlano(base: number, plano: PlanoDaAssinatura): number {
  return base * capacidadesDoPlano(plano).multiplicadorDeBusca
}

/**
 * Cota de quem já era assinante quando o número baixou: 600 chamadas, as "200 buscas por mês" que
 * a página de assinatura prometia. Decisão do fundador (18/11/2026): vale até o fim do mês de
 * calendário em que o período já pago acaba; do dia 1º seguinte em diante, `CHAMADAS_POR_MES`. A
 * leitura dos pagamentos fica em `uso.ts` (`limiteDeChamadas`).
 */
export const CHAMADAS_POR_MES_ANTIGAS = 600

/**
 * Instante em que a cota de 300 chamadas já estava em produção. O deploy do PR #84 foi disparado
 * às 05:42:45Z de 18/11/2026 e terminou minutos depois; o corte fica às 05:50Z, com folga, para
 * quem pagou vendo a página antiga (a das 200 buscas) ficar com a cota antiga. Pagamento
 * confirmado antes disto foi feito com a promessa antiga.
 */
export const CORTE_DA_COTA_ANTIGA: Instante = Date.parse('2026-11-18T05:50:00Z')

/**
 * Período de um pagamento antigo sem `periodo_ate` gravado: 30 dias a partir do pagamento. Todo
 * pagamento confirmado grava o período (`registrarPagamentoConfirmado`); é só uma reserva.
 */
export const PERIODO_PRESUMIDO_MS = 30 * 24 * HORA_MS

/** A partir desta fração do limite, a tela avisa que a cota está acabando. */
export const FRACAO_DO_AVISO = 0.8

const FUSO_DE_BRASILIA_MS = -3 * HORA_MS

/** Início e fim (exclusivo) do mês de Brasília que contém `agora`, em milissegundos UTC. */
export function mesDaCota(agora: Instante): { inicio: Instante; fim: Instante } {
  const local = new Date(agora + FUSO_DE_BRASILIA_MS)
  const ano = local.getUTCFullYear()
  const mes = local.getUTCMonth()
  return {
    inicio: Date.UTC(ano, mes, 1) - FUSO_DE_BRASILIA_MS,
    fim: Date.UTC(ano, mes + 1, 1) - FUSO_DE_BRASILIA_MS,
  }
}

/**
 * - `livre`: abaixo de 80%.
 * - `aviso`: de 80% até antes do limite; a busca segue, com aviso.
 * - `esgotada`: chegou ao limite; busca nova é recusada até o mês virar.
 * - `ilimitada`: conta do fundador.
 */
export type NivelDaCota = 'livre' | 'aviso' | 'esgotada' | 'ilimitada'

/** Situação da cota no mês. É também o que a tela recebe (só números e texto, sem dado sensível). */
export interface SituacaoDaCota {
  nivel: NivelDaCota
  /** Chamadas ao Google feitas no mês. */
  usadas: number
  /** `null` na conta sem cota. */
  limite: number | null
  /** `null` na conta sem cota. Nunca negativo. */
  restantes: number | null
  /** De 0 a 100, arredondado para baixo. `null` na conta sem cota. */
  percentual: number | null
  /** Quando a cota renova: meia-noite do dia 1º do mês seguinte, em Brasília. */
  renovaEm: Instante
  /** `false` só quando a cota está esgotada. */
  podeBuscar: boolean
}

export interface UsoDaCota {
  usadas: number
  papel: PapelDaConta
  agora: Instante
  /** Padrão: `CHAMADAS_POR_MES`. */
  limite?: number
}

/** Calcula a situação da cota a partir do uso do mês. */
export function situacaoDaCota({
  usadas,
  papel,
  agora,
  limite = CHAMADAS_POR_MES,
}: UsoDaCota): SituacaoDaCota {
  const renovaEm = mesDaCota(agora).fim
  const usadasValidas = Math.max(0, Math.floor(usadas))
  if (papel === 'fundador') {
    return {
      nivel: 'ilimitada',
      usadas: usadasValidas,
      limite: null,
      restantes: null,
      percentual: null,
      renovaEm,
      podeBuscar: true,
    }
  }
  const restantes = Math.max(0, limite - usadasValidas)
  const percentual = limite > 0 ? Math.min(100, Math.floor((usadasValidas / limite) * 100)) : 100
  const nivel: NivelDaCota =
    usadasValidas >= limite
      ? 'esgotada'
      : usadasValidas >= limite * FRACAO_DO_AVISO
        ? 'aviso'
        : 'livre'
  return {
    nivel,
    usadas: usadasValidas,
    limite,
    restantes,
    percentual,
    renovaEm,
    podeBuscar: nivel !== 'esgotada',
  }
}

const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const

/** Data da renovação por extenso, no calendário de Brasília: "1º de dezembro". */
export function dataDaRenovacao(renovaEm: Instante): string {
  const local = new Date(renovaEm + FUSO_DE_BRASILIA_MS)
  const dia = local.getUTCDate()
  return `${dia === 1 ? '1º' : dia} de ${MESES[local.getUTCMonth()]}`
}

/**
 * A cota em buscas, para a tela (RF10, mockup 08: "gasta 1 das suas 100 buscas do mês"). A conta
 * continua sendo em chamadas: cada busca reserva `PAGINAS_POR_BUSCA` chamadas, então 300 chamadas
 * são as 100 buscas que a página de assinatura promete (e 600, as 200 da cota antiga). `null` na
 * conta sem cota.
 */
export function buscasDoLimite(situacao: Pick<SituacaoDaCota, 'limite'>): number | null {
  if (situacao.limite === null) return null
  return Math.round(situacao.limite / PAGINAS_POR_BUSCA)
}

/** Mensagem da busca recusada por cota esgotada. */
export function mensagemDeCotaEsgotada(situacao: Pick<SituacaoDaCota, 'renovaEm'>): string {
  return (
    `Você usou todas as buscas deste mês. A cota renova em ${dataDaRenovacao(situacao.renovaEm)}. ` +
    'As buscas que você já fez continuam disponíveis: abra uma delas em "Buscas anteriores" para ' +
    'usar as empresas que ainda não entraram em campanha.'
  )
}

/** Aviso de cota acabando (`nivel === 'aviso'`), ou `null` fora dele. */
export function mensagemDeAvisoDaCota(situacao: SituacaoDaCota): string | null {
  if (situacao.nivel !== 'aviso') return null
  return (
    `Você já usou ${situacao.percentual}% das buscas deste mês. ` +
    `A cota renova em ${dataDaRenovacao(situacao.renovaEm)}.`
  )
}
