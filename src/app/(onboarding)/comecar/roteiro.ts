// O roteiro fixo da conversa do começo com a assistente (`design/telas/comecar.html`, quadros 01 a 09).
// Nada aqui decide a ordem por IA: cada fala sai do que já foi respondido. Arquivo puro (sem React),
// para a conversa e os testes usarem as mesmas regras.
import { OFERTA_PADRAO_POR_TRILHA } from '@/app/api/onboarding/_lib/padroes'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'
import type { Municipio } from '@shared/contratos/receita'

/**
 * As etapas da conversa, na ordem. Antes de pagar: o tipo de empresa, a cidade, a busca grátis e o
 * resultado dela, o aceite dos termos, o que você vende e a mensagem pronta. Depois de pagar: onde
 * avisar, os dias e o horário e conectar o número.
 */
export type EtapaDaConversa =
  | 'tipo'
  | 'cidade'
  | 'buscando'
  | 'resultado'
  | 'termos'
  | 'oferta'
  | 'mensagem'
  | 'aviso'
  | 'janela'
  | 'numero'
  | 'pronto'

/** Quanto da barra fina do topo cada etapa enche (quadros 01 a 05 e 08). */
export const PROGRESSO_DA_ETAPA: Record<EtapaDaConversa, number> = {
  tipo: 10,
  cidade: 35,
  buscando: 50,
  // Poucas, nenhuma ou falhou (quadros 06 e 07) ficam na metade; o "Achei" sobe para 65.
  resultado: 50,
  termos: 65,
  oferta: 80,
  mensagem: 100,
  // Depois de pagar a barra recomeça: o número, onde avisar e os dias e o horário.
  numero: 35,
  aviso: 65,
  janela: 85,
  pronto: 100,
}

/** Sugestões de tipo de empresa (quadro 01): um toque responde. */
export const SUGESTOES_DE_TIPO = ['Barbearia', 'Restaurante', 'Academia'] as const

/** As respostas de um toque para "O que você vende para elas?" (quadro 04). */
export const SUGESTOES_DE_OFERTA: readonly { rotulo: string; trilha: TrilhaDeOferta | null }[] = [
  { rotulo: 'Sites', trilha: 'sites' },
  { rotulo: 'Tráfego pago', trilha: 'marketing' },
  // Sem padrão: a assistente pede o texto.
  { rotulo: 'Outra coisa', trilha: null },
]

/**
 * Como a resposta do "O que você vende" aparece no balão branco: o nome da sugestão tocada, ou o
 * que a pessoa escreveu.
 */
export function rotuloDaOferta(trilha: TrilhaDeOferta | null, oferta: string | undefined): string {
  const sugestao = SUGESTOES_DE_OFERTA.find(
    (opcao) => opcao.trilha !== null && opcao.trilha === trilha,
  )
  if (sugestao && trilha && oferta === OFERTA_PADRAO_POR_TRILHA[trilha]) return sugestao.rotulo
  return oferta?.trim() || sugestao?.rotulo || ''
}

/** "Barbearia" vira "barbearias" na fala da assistente; o que já termina em "s" fica. */
export function noPlural(tipo: string): string {
  const limpo = tipo.trim()
  const minusculo = limpo.charAt(0).toLowerCase() + limpo.slice(1)
  if (/s$/i.test(minusculo) || /\s/.test(minusculo)) return minusculo
  if (/[aeiou]$/i.test(minusculo)) return `${minusculo}s`
  return minusculo
}

/** Sem acento, sem caixa e sem espaço sobrando: para comparar o nome digitado com o da lista. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** O que a pessoa escreveu é um CEP (8 dígitos, com ou sem traço). */
export function ehCep(texto: string): boolean {
  return /^\d{5}-?\d{3}$/.test(texto.trim())
}

/**
 * O que fazer com a cidade escrita, a partir das cidades que a lista devolveu (`/api/cidades`):
 *
 * - `cidade`: uma só serve (o nome bate com uma, ou a lista só tem uma). Busca nela.
 * - `escolher`: mais de uma serve ("São José" em vários estados). A assistente pergunta qual.
 * - `texto`: a lista não achou nada. Busca com o nome escrito (o Google ainda acha a cidade).
 */
export type CidadeResolvida =
  | { tipo: 'cidade'; cidade: Municipio }
  | { tipo: 'escolher'; opcoes: Municipio[] }
  | { tipo: 'texto'; texto: string }

/** Até quantas cidades a assistente oferece em toques quando o nome serve para mais de uma. */
export const CIDADES_PARA_ESCOLHER = 4

export function resolverCidade(texto: string, cidades: Municipio[]): CidadeResolvida {
  const digitado = normalizar(texto)
  // "Campinas, SP" ou "Campinas - SP": o estado escrito desempata.
  const comUf = /^(.*?)[\s,/-]+([a-z]{2})$/.exec(digitado)
  if (comUf) {
    const [, nome, uf] = comUf
    const certa = cidades.find((c) => normalizar(c.nome) === nome && c.uf.toLowerCase() === uf)
    if (certa) return { tipo: 'cidade', cidade: certa }
  }
  const mesmoNome = cidades.filter((c) => normalizar(c.nome) === digitado)
  if (mesmoNome.length === 1) return { tipo: 'cidade', cidade: mesmoNome[0]! }
  if (mesmoNome.length > 1) {
    return { tipo: 'escolher', opcoes: mesmoNome.slice(0, CIDADES_PARA_ESCOLHER) }
  }
  if (cidades.length === 1) return { tipo: 'cidade', cidade: cidades[0]! }
  if (cidades.length > 1)
    return { tipo: 'escolher', opcoes: cidades.slice(0, CIDADES_PARA_ESCOLHER) }
  return { tipo: 'texto', texto: texto.trim() }
}
