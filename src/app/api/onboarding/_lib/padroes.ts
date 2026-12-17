// Padrões do começo em conversa (#593; DESIGN.md, registro "Entrar e o começo em conversa com a
// assistente", 10/12/2026). Antes de pagar, a conversa pergunta só o tipo de empresa, a cidade e o que a
// pessoa vende. O resto do perfil, que no fluxo de telas era passo obrigatório (trilha, como se
// apresenta, preço, texto do perfil e estilo), entra com os valores abaixo e vira ajuste opcional
// na Conta. Arquivo puro: a rota (`salvarOfertaDoComeco`) e os testes usam as mesmas regras.
import { ESTILO_PADRAO, type IdDoEstilo } from '@shared/agente/estilos'
import { contemLink } from '@shared/agente/regras'
import type { TrilhaDeOferta } from '@shared/contratos/oferta'

/**
 * Trilha de quem escreve o que vende em vez de tocar numa sugestão. "Outra oferta" é a genérica: a
 * redação e os estilos dela não supõem site nem marketing e usam só o que a pessoa disse.
 */
export const TRILHA_DA_OFERTA_ESCRITA: TrilhaDeOferta = 'outra'

/**
 * O que a pessoa vende quando só toca na sugestão ("Sites", "Tráfego pago"). "Outra coisa" não
 * tem padrão: a conversa pede o texto.
 */
export const OFERTA_PADRAO_POR_TRILHA: Partial<Record<TrilhaDeOferta, string>> = {
  sites: 'Criação de sites para empresas',
  marketing: 'Gestão de tráfego pago para empresas',
}

/** Estilo da primeira mensagem: o padrão da plataforma ("Direto"). */
export const ESTILOS_PADRAO_DO_COMECO: readonly IdDoEstilo[] = [ESTILO_PADRAO]

/**
 * Preço "a partir de": nenhum. O PJ Closer nunca inventa valor; sem preço, o agente não fala em
 * valores e passa a conversa quando perguntam (`instrucoesDaDecisao`). Informar é ajuste na Conta.
 */
export const PRECO_PADRAO_DO_COMECO: number | null = null

/** Mesmo teto da pergunta "Como você se apresenta" (`validarRespostas`). */
export const TAMANHO_MAXIMO_DA_APRESENTACAO = 80
/** Mesmo teto das respostas da entrevista. */
export const TAMANHO_MAXIMO_DA_OFERTA = 600

/**
 * Como o vendedor se apresenta, tirado do nome do login: o primeiro nome ("Ana Souza" vira
 * "Ana"), que é como se fala no WhatsApp. Pula abreviação de título ("Dr. João" vira "João").
 * `null` quando o login não traz um nome que sirva (vazio ou com link): aí a conversa pergunta.
 */
export function nomeDeApresentacaoPadrao(nomeDoLogin: string | null | undefined): string | null {
  const partes = (nomeDoLogin ?? '').trim().split(/\s+/).filter(Boolean)
  // Só título ("Dr."), sem nome: a conversa pergunta.
  const primeiro = partes.find((parte) => !parte.endsWith('.'))
  if (!primeiro || contemLink(primeiro)) return null
  const nome = primeiro.charAt(0).toUpperCase() + primeiro.slice(1)
  return nome.slice(0, TAMANHO_MAXIMO_DA_APRESENTACAO)
}

/** A oferta como entra na frase do perfil: sem espaço sobrando nem pontuação no fim. */
function ofertaNaFrase(oferta: string): string {
  return oferta
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\s.,;:!]+$/, '')
}

/**
 * O texto do perfil de oferta montado sem IA, na hora (a conversa não espera a redação): quem é, o
 * que oferece com as palavras da pessoa e que valores e condições ela combina direto. Nada além do
 * que foi dito: o agente usa este texto como fonte de verdade.
 */
export function textoDoPerfilPadrao(nomeDeApresentacao: string, oferta: string): string {
  return (
    `Sou ${nomeDeApresentacao.trim()}. O que eu ofereço: ${ofertaNaFrase(oferta)}. ` +
    'Valores, prazos e condições eu combino direto com cada empresa.'
  )
}
