// Assumir a conversa com um toque (RF70, E5.4): o pedido "assumo" do gestor ou do responsável pelo
// WhatsApp, em resposta ao aviso de passagem ou à ficha, e os textos de volta. Regras puras; quem
// acha a conversa, cala o agente e responde é o motor (`motor/src/conversa/assumir.ts`).
//
// A conversa sai do código curto do link que o aviso e a ficha trazem (`/c/<código>`): escrito
// depois do "assumo", colado com o link, ou lido da mensagem citada (quando o WhatsApp entregar a
// citação). Sem código, vale a única conversa esperando a pessoa.

/** O que decide se o agente ainda fala na conversa (os campos da conversa no banco). */
export interface SituacaoDaConversa {
  origem: string
  estagio: string | null
  falando: string
  precisaDoUsuario: boolean
  pausadoAte: number | null
  encerradaEm: number | null
}

/**
 * Há o que assumir: conversa do funil ainda aberta em que o agente fala, espera a pessoa ou está
 * só pausado por 24 horas (depois da pausa ele voltaria). Fora do funil o agente nunca fala.
 * O mesmo critério vale para o "assumo" pelo WhatsApp e para o botão da plataforma.
 */
export function agenteAindaFalaNela(conversa: SituacaoDaConversa): boolean {
  const noFunil = conversa.origem === 'bot' || conversa.estagio !== null
  return (
    noFunil &&
    conversa.encerradaEm === null &&
    (conversa.falando === 'bot' || conversa.precisaDoUsuario || conversa.pausadoAte !== null)
  )
}

/** O pedido de assumir. `codigo`: o código curto da conversa, ou `null` (vale a única esperando). */
export interface PedidoDeAssumir {
  codigo: string | null
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

const ASSUMO =
  /^(?:eu\s+)?(?:assumo|assumir|assume)(?:\s+(?:a\s+)?(?:conversa|essa|esta))?\b([\s\S]*)$/
const CODIGO_NO_LINK = /\/c\/([0-9a-f]{8,32})\b/
// O código curto é o começo do id da conversa, sem hífen: hexadecimal, de 8 a 32 caracteres.
const CODIGO_SOLTO = /^#?([0-9a-f]{8,32})$/

/** Código curto de um link de conversa (`…/c/<código>`) dentro de um texto, ou `null`. */
export function codigoNoTexto(texto: string | null | undefined): string | null {
  if (!texto) return null
  return normalizar(texto).match(CODIGO_NO_LINK)?.[1] ?? null
}

/**
 * Lê a mensagem do gestor ou do responsável. Vale a mensagem inteira: "assumo", "eu assumo",
 * "assumo abc123def0", "assumo https://…/c/abc123def0". Qualquer outra coisa ("assumo que sim, pode
 * marcar") é `null` e segue o caminho de sempre. `citada`: o texto da mensagem a que ela responde
 * (o aviso ou a ficha), de onde sai o código quando a pessoa só escreve "assumo".
 */
export function lerPedidoDeAssumir(texto: string, citada?: string | null): PedidoDeAssumir | null {
  const limpo = normalizar(texto)
  const achado = limpo.match(ASSUMO)
  if (!achado) return null
  const resto = achado[1].replace(/[.!:,]+/g, ' ').trim()
  if (!resto) return { codigo: codigoNoTexto(citada) }
  const codigo = resto.match(CODIGO_NO_LINK)?.[1] ?? resto.match(CODIGO_SOLTO)?.[1] ?? null
  return codigo ? { codigo } : null
}

/** Uma conversa que a pessoa pode assumir, na lista de quando há mais de uma. */
export interface ConversaParaAssumir {
  empresa: string
  codigo: string
}

export type RespostaDoAssumir =
  | { tipo: 'assumida'; empresa: string; link: string }
  | { tipo: 'ja_com_voces'; empresa: string; link: string }
  | { tipo: 'encerrada'; empresa: string }
  | { tipo: 'nao_achada' }
  | { tipo: 'nenhuma_esperando' }
  | { tipo: 'varias'; conversas: ConversaParaAssumir[] }

/** Quantas conversas a lista mostra quando há mais de uma esperando. */
export const CONVERSAS_NA_LISTA = 5

/** O que volta a quem pediu para assumir, no mesmo WhatsApp. */
export function textoDaRespostaDoAssumir(resposta: RespostaDoAssumir): string {
  switch (resposta.tipo) {
    case 'assumida':
      return `Pronto: a conversa com ${resposta.empresa} é sua. O agente parou nela e só volta se você devolver pela plataforma: ${resposta.link}`
    case 'ja_com_voces':
      return `A conversa com ${resposta.empresa} já está com vocês: o agente não responde nela. Para devolver ao agente, use a plataforma: ${resposta.link}`
    case 'encerrada':
      return `A conversa com ${resposta.empresa} já terminou: não há o que assumir.`
    case 'nao_achada':
      return 'Não achei essa conversa. Confira o código (o fim do link da conversa, depois de /c/) e mande de novo: assumo <código>.'
    case 'nenhuma_esperando':
      return 'Não há conversa esperando você agora. Para assumir outra, mande "assumo" com o código do link da conversa (o que vem depois de /c/).'
    case 'varias': {
      const lista = resposta.conversas
        .slice(0, CONVERSAS_NA_LISTA)
        .map((c) => `• ${c.empresa}: assumo ${c.codigo}`)
      const resto = resposta.conversas.length - lista.length
      return [
        `Há ${resposta.conversas.length} conversas esperando você. Mande qual quer assumir:`,
        ...lista,
        ...(resto > 0 ? [`(e mais ${resto} na plataforma)`] : []),
      ].join('\n')
    }
  }
}
