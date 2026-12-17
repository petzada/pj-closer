// Tabela de preços do custo variável por cliente: o único lugar que converte uso em dinheiro
// (decisão do fundador, 25/11/2026; `docs/prd.md`, seção 6). Regras puras.
//
// Os serviços cobram em dólar (IA, Google Maps, Whisper) e a conexão em reais. O câmbio é lido de
// `configuracoes` (chave `CHAVE_DO_CAMBIO`, mudada no painel sem deploy); sem registro válido, vale
// `CAMBIO_PADRAO`. O custo é calculado na leitura: mudar um preço aqui ou o câmbio no painel muda a
// conta de todos os meses (o uso fica gravado em unidades, não em dinheiro).
//
// Fontes:
// - IA: `shared/agente/modelos/precos.ts` (conferidos em 2026-11-11). A DeepSeek no pico é outro
//   item, gravado na hora da chamada.
// - Google Maps: Places API (New), Text Search Enterprise, US$ 35 por mil chamadas (tabela de
//   preços do Google, a conferir no faturamento). A franquia gratuita do Google é da plataforma
//   toda, não de cada conta, e fica fora: o custo erra para cima.
// - Transcrição: Whisper no Workers AI, US$ 0,0005 por minuto de áudio (estimativa a conferir no
//   faturamento da Cloudflare; centavos por mês, mesmo errado).
// - Conexão: WhatsMiau, R$ 12 por instância por mês (valor informado pelo fundador em
//   06/12/2026; seção 4).
import {
  PRECO_DEEPSEEK_FORA_DO_PICO,
  PRECO_DEEPSEEK_NO_PICO,
  PRECO_HAIKU,
  horarioDePicoDaDeepSeek,
  type TabelaDePreco,
} from '../agente/modelos/precos'
import type { IdDoModelo, UsoDoModelo } from '../contratos/ia'
import type { Instante } from '../contratos/tempo'
import type { ItemDeUso, UsoDoMes } from '../contratos/uso'
import { DESLOCAMENTO_DE_BRASILIA_MS, diaEmBrasilia } from '../regras/brasilia'

/** Chave do câmbio em `configuracoes`: reais por dólar, com ponto decimal (`5.40`). */
export const CHAVE_DO_CAMBIO = 'cambio_dolar'
/** Câmbio sem registro no painel (reais por dólar). */
export const CAMBIO_PADRAO = 5.4
/** Faixa aceita para o câmbio: fora dela é erro de digitação. */
export const CAMBIO_MINIMO = 1
export const CAMBIO_MAXIMO = 20

/** Google Maps, Text Search Enterprise: dólares por chamada cobrada. */
export const PRECO_DO_MAPS_POR_CHAMADA = 0.035
/** Whisper no Workers AI: dólares por minuto de áudio. */
export const PRECO_DA_TRANSCRICAO_POR_MINUTO = 0.0005
/**
 * Custo fixo de uma conexão do WhatsApp no mês, em centavos de real: por vendedor que teve conexão
 * no mês (seção 16; cada vendedor tem a instância dele no WhatsMiau).
 */
export const CUSTO_DA_CONEXAO_CENTAVOS = 1_200

/**
 * Taxa de cada cobrança paga, em centavos de real, por meio (seção 16, "Custo e margem",
 * 06/12/2026): cartão na AbacatePay perto de R$ 1,90; Pix Automático na Woovi entre R$ 0,50 e
 * 0,80 (fica o teto, para a margem errar para baixo). Vale para a assinatura e para cada vendedor
 * adicional (R$ 37), que tem cobrança própria.
 */
export const TAXA_DA_COBRANCA_CENTAVOS = { cartao: 190, pix_automatico: 80 } as const

const PRECO_DA_IA: Record<
  Extract<ItemDeUso, 'ia_haiku' | 'ia_deepseek_flash' | 'ia_deepseek_flash_pico'>,
  TabelaDePreco
> = {
  ia_haiku: PRECO_HAIKU,
  ia_deepseek_flash: PRECO_DEEPSEEK_FORA_DO_PICO,
  ia_deepseek_flash_pico: PRECO_DEEPSEEK_NO_PICO,
}

/** Item de uso de uma chamada de IA: a DeepSeek no pico é item à parte (preço dobrado). */
export function itemDaIA(modelo: IdDoModelo, quando: Instante): ItemDeUso {
  if (modelo === 'haiku') return 'ia_haiku'
  return horarioDePicoDaDeepSeek(new Date(quando)) ? 'ia_deepseek_flash_pico' : 'ia_deepseek_flash'
}

/** Câmbio gravado no painel, ou `null` se o texto não for um câmbio válido. */
export function lerCambio(valor: string | null | undefined): number | null {
  if (!valor) return null
  const numero = Number(valor.trim().replace(',', '.'))
  if (!Number.isFinite(numero) || numero < CAMBIO_MINIMO || numero > CAMBIO_MAXIMO) return null
  return numero
}

function custoDosTokens(preco: TabelaDePreco, uso: UsoDoModelo): number {
  const emCache = Math.min(uso.tokensEmCache ?? 0, uso.tokensEntrada)
  const semCache = uso.tokensEntrada - emCache
  return (
    (semCache * preco.entrada + emCache * preco.entradaEmCache + uso.tokensSaida * preco.saida) /
    1_000_000
  )
}

/** Custo de um item de uso do mês, em dólares. */
export function custoEmDolaresDoItem(uso: UsoDoMes): number {
  switch (uso.item) {
    case 'ia_haiku':
    case 'ia_deepseek_flash':
    case 'ia_deepseek_flash_pico':
      return custoDosTokens(PRECO_DA_IA[uso.item], uso)
    case 'maps_text_search':
      return uso.quantidade * PRECO_DO_MAPS_POR_CHAMADA
    case 'transcricao':
      return (uso.quantidade / 60) * PRECO_DA_TRANSCRICAO_POR_MINUTO
  }
}

/** Rubricas do custo de uma conta no mês: os itens gravados e a conexão. */
export type RubricaDoCusto = ItemDeUso | 'conexao'

export interface CustoDoMes {
  /** Centavos de real por rubrica (só as que custaram algo). */
  porRubrica: Partial<Record<RubricaDoCusto, number>>
  /** Total em centavos de real (sem arredondar cada rubrica antes de somar). */
  totalCentavos: number
}

/**
 * Custo de uma conta num mês, em centavos de real: os usos gravados pelo câmbio, mais R$ 12 por
 * vendedor que teve uma conexão no mês.
 */
export function custoDoMes(dados: {
  usos: readonly UsoDoMes[]
  /** Vendedores da conta que tiveram uma conexão em algum momento do mês. */
  vendedoresComConexao: number
  cambio: number
}): CustoDoMes {
  const porRubrica: Partial<Record<RubricaDoCusto, number>> = {}
  let total = 0
  for (const uso of dados.usos) {
    const centavos = custoEmDolaresDoItem(uso) * dados.cambio * 100
    if (centavos <= 0) continue
    porRubrica[uso.item] = (porRubrica[uso.item] ?? 0) + centavos
    total += centavos
  }
  if (dados.vendedoresComConexao > 0) {
    const conexao = CUSTO_DA_CONEXAO_CENTAVOS * dados.vendedoresComConexao
    porRubrica.conexao = conexao
    total += conexao
  }
  return { porRubrica, totalCentavos: total }
}

/** Bytes por segundo de uma nota de voz do WhatsApp (Opus a uns 16 kbit/s). */
export const BYTES_POR_SEGUNDO_DE_AUDIO = 2_000

/** Segundos de áudio estimados pelo tamanho do arquivo (no mínimo 1). */
export function segundosDeAudio(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / BYTES_POR_SEGUNDO_DE_AUDIO))
}

/** Mês de Brasília (`AAAA-MM`) do instante: é a chave do uso gravado. */
export function mesDeBrasilia(instante: Instante): string {
  return diaEmBrasilia(instante).slice(0, 7)
}

/** `AAAA-MM` válido? */
export function ehMes(valor: unknown): valor is string {
  return typeof valor === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(valor)
}

/** Início (incluído) e fim (excluído) do mês de Brasília `AAAA-MM`, em ms desde 1970. */
export function limitesDoMes(mes: string): { inicio: Instante; fim: Instante } {
  const [ano, numero] = mes.split('-').map(Number) as [number, number]
  return {
    inicio: Date.UTC(ano, numero - 1, 1) + DESLOCAMENTO_DE_BRASILIA_MS,
    fim: Date.UTC(ano, numero, 1) + DESLOCAMENTO_DE_BRASILIA_MS,
  }
}

/** O mês anterior a `AAAA-MM`. */
export function mesAnterior(mes: string): string {
  const { inicio } = limitesDoMes(mes)
  return mesDeBrasilia(inicio - 1)
}
