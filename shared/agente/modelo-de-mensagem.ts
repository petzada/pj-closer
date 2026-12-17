// Modelo de mensagem do próprio usuário (`AbordagemPropria`): variáveis, preenchimento e as regras
// que o texto precisa cumprir. Puro e sem IA: a tela usa para conferir enquanto o usuário digita, a
// rota confere ao salvar e o motor confere o texto pronto antes de enviar.
//
// Regras escolhidas pelo fundador (30/11/2026): sem link e no máximo 600 caracteres. Continuam as
// regras fixas da plataforma, que valem para todo texto do bot: não se apresentar como robô ou
// assistente, não negar ser automatizado, não fingir conhecer o lead e não prometer resultado.
// Diferente da mensagem escrita pela IA, o texto do usuário pode ter preço e não precisa dizer em
// nome de quem fala.
import {
  MAXIMO_DE_VERSOES,
  MODOS_DA_ABORDAGEM_PROPRIA,
  type AbordagemPropria,
} from '../contratos/abordagem'
import type { Instante } from '../contratos/tempo'
import { horarioDeBrasilia } from '../regras/brasilia'
import {
  contemLink,
  fingeConhecerOLead,
  negaSerAutomatizado,
  ofereceSaida,
  prometeResultado,
  seApresentaComoAutomatizado,
} from './regras'

/** O mesmo teto da mensagem escrita pela IA (`TAMANHO_MAXIMO_DA_PRIMEIRA_MENSAGEM`). */
export const TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA = 600

export const VARIAVEIS_DA_MENSAGEM = ['saudacao', 'empresa', 'nicho', 'cidade'] as const
export type VariavelDaMensagem = (typeof VARIAVEIS_DA_MENSAGEM)[number]

/** Como cada variável aparece na tela, com o que ela vira. */
export const DESCRICAO_DAS_VARIAVEIS: Record<VariavelDaMensagem, string> = {
  saudacao: '"Bom dia", "Boa tarde" ou "Boa noite", conforme a hora do envio',
  empresa: 'nome da empresa',
  nicho: 'tipo de negócio, como "salão de beleza"',
  cidade: 'cidade da empresa',
}

export type ValoresDaMensagem = Record<VariavelDaMensagem, string | null>

/** `{empresa}`, `{ Cidade }`, `{saudação}`: chaves com uma palavra dentro. */
const PADRAO_DA_VARIAVEL = /\{\s*([^{}\s]+)\s*\}/g

function normalizarNome(nome: string): string {
  return nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function ehVariavel(nome: string): nome is VariavelDaMensagem {
  return (VARIAVEIS_DA_MENSAGEM as readonly string[]).includes(nome)
}

/** Variáveis usadas no texto, normalizadas (`{Saudação}` vira `saudacao`), sem repetição. */
export function variaveisDoTexto(texto: string): string[] {
  return [
    ...new Set([...texto.matchAll(PADRAO_DA_VARIAVEL)].map((casou) => normalizarNome(casou[1]!))),
  ]
}

/** "Bom dia" até 11h59, "Boa tarde" até 17h59 e "Boa noite" depois, no horário de Brasília. */
export function saudacaoDaHora(agora: Instante): string {
  const hora = Math.floor(horarioDeBrasilia(agora).minutosDoDia / 60)
  if (hora >= 5 && hora < 12) return 'Bom dia'
  if (hora >= 12 && hora < 18) return 'Boa tarde'
  return 'Boa noite'
}

/**
 * Troca as variáveis pelos valores. `null` quando o texto usa uma variável sem valor para esta
 * empresa (por exemplo, `{cidade}` numa empresa sem cidade): essa versão não serve para ela.
 */
export function preencherMensagem(texto: string, valores: ValoresDaMensagem): string | null {
  let faltou = false
  const pronto = texto.replace(PADRAO_DA_VARIAVEL, (original, nome: string) => {
    const chave = normalizarNome(nome)
    if (!ehVariavel(chave)) return original
    const valor = valores[chave]?.trim()
    if (!valor) {
      faltou = true
      return original
    }
    return valor
  })
  if (faltou) return null
  return pronto
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim()
}

/** Problemas de um texto já preenchido diante das regras. Lista vazia: pode enviar. */
export function problemasDoTextoProprio(texto: string): string[] {
  const limpo = texto.trim()
  if (!limpo) return ['A mensagem está vazia.']
  const problemas: string[] = []
  if (contemLink(limpo)) {
    problemas.push('Tire o link ou endereço de site: a primeira mensagem não pode ter link.')
  }
  if (limpo.length > TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA) {
    problemas.push(
      `Use no máximo ${TAMANHO_MAXIMO_DA_MENSAGEM_PROPRIA} caracteres (tem ${limpo.length}).`,
    )
  }
  if (seApresentaComoAutomatizado(limpo)) {
    problemas.push(
      'Não se apresente como assistente, robô ou mensagem automática: isso leva ao filtro de spam do WhatsApp.',
    )
  }
  if (negaSerAutomatizado(limpo)) {
    problemas.push('Não diga que não é robô ou que é uma pessoa de verdade.')
  }
  if (fingeConhecerOLead(limpo)) {
    problemas.push('Não finja já conhecer a empresa (ser cliente, ter passado lá, indicação).')
  }
  if (prometeResultado(limpo)) {
    problemas.push('Não prometa ou garanta resultado (vendas, clientes, primeiro lugar no Google).')
  }
  if (ofereceSaida(limpo)) {
    problemas.push(
      'Tire o "responda SAIR": quem não quer conversa diz, e o PJ Closer para na hora e não volta.',
    )
  }
  return problemas
}

/** Problemas de uma versão como o usuário escreveu, antes de preencher. Lista vazia: pode salvar. */
export function problemasDaVersao(texto: string): string[] {
  if (!texto.trim()) return ['A mensagem está vazia.']
  const desconhecidas = variaveisDoTexto(texto).filter((nome) => !ehVariavel(nome))
  const problemas: string[] = []
  if (desconhecidas.length) {
    problemas.push(
      `Não conhecemos ${desconhecidas.map((nome) => `{${nome}}`).join(', ')}. Use só ${VARIAVEIS_DA_MENSAGEM.map((nome) => `{${nome}}`).join(', ')}.`,
    )
  }
  return [...problemas, ...problemasDoTextoProprio(texto)]
}

/**
 * Problemas da abordagem inteira, com o número da versão quando há mais de uma. Lista vazia: pode
 * salvar. É a conferência da rota; a tela usa `problemasDaVersao` em cada caixa.
 */
export function problemasDaAbordagemPropria(abordagem: AbordagemPropria): string[] {
  if (!(MODOS_DA_ABORDAGEM_PROPRIA as readonly string[]).includes(abordagem.modo)) {
    return ['Escolha como a mensagem sai: variando a cada empresa ou exatamente como escrita.']
  }
  const versoes = abordagem.versoes
  if (versoes.length === 0) return ['Escreva a sua mensagem.']
  if (versoes.length > MAXIMO_DE_VERSOES) {
    return [`Use no máximo ${MAXIMO_DE_VERSOES} versões da mensagem.`]
  }
  return versoes.flatMap((texto, indice) =>
    problemasDaVersao(texto).map((problema) =>
      versoes.length > 1 ? `Versão ${indice + 1}: ${problema}` : problema,
    ),
  )
}

/** Tira espaços sobrando e versões vazias, sem repetir versões iguais. */
export function limparAbordagemPropria(abordagem: AbordagemPropria): AbordagemPropria {
  const versoes = [...new Set(abordagem.versoes.map((texto) => texto.trim()).filter(Boolean))]
  return { modo: abordagem.modo, versoes }
}
