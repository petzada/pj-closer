// Aprovação das 20 primeiras conversas de cada agente (RF29): o código curto de cada resposta, o
// aviso ao gestor no WhatsApp e a leitura do que ele responde ("ok", "editar", "não", "liberar").
// Funções puras; o envio e a fila são do motor (`motor/src/conversa/`).

/** Tamanho máximo do texto editado pelo gestor (o mesmo teto de uma mensagem do agente). */
export const TAMANHO_MAXIMO_DA_EDICAO = 1000
/** Trecho da mensagem do lead e da proposta no aviso. */
const TRECHO_NO_AVISO = 400

/**
 * O que espera o gestor: a resposta ao lead, a despedida da recusa ou a fala de passagem escrita
 * pela decisão (a última fala ao lead antes da pessoa responsável assumir).
 */
export type TipoDaAprovacao = 'resposta' | 'despedida' | 'passagem'

const PREFIXOS: Record<TipoDaAprovacao, string> = {
  resposta: 'aprovar',
  despedida: 'aprovar-despedida',
  passagem: 'aprovar-passagem',
}

/**
 * Chave da proposta na fila (`fila_de_aprovacao.id`), fixa por mensagem do lead: a repetição do
 * evento acha a mesma proposta. A despedida e a fala de passagem têm chave própria.
 */
export function chaveDaAprovacao(tipo: TipoDaAprovacao, mensagemDoLead: string): string {
  return `${PREFIXOS[tipo]}:${mensagemDoLead}`
}

/** A mensagem do lead que a proposta responde, e o tipo. `null`: chave de outro tipo. */
export function origemDaAprovacao(
  id: string,
): { tipo: TipoDaAprovacao; mensagemDoLead: string } | null {
  const [prefixo, ...resto] = id.split(':')
  const mensagemDoLead = resto.join(':')
  if (!mensagemDoLead) return null
  const tipo = (Object.keys(PREFIXOS) as TipoDaAprovacao[]).find((t) => PREFIXOS[t] === prefixo)
  return tipo ? { tipo, mensagemDoLead } : null
}

/** Letras e números sem os que se confundem (0 e O, 1 e I). */
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Código curto (4 caracteres) da proposta, para o gestor dizer qual aprova. Estável por id. */
export function codigoDaAprovacao(id: string): string {
  // FNV-1a de 32 bits: barato, sem `crypto` assíncrono, e bem espalhado para poucas pendentes.
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  let codigo = ''
  for (let i = 0; i < 4; i += 1) {
    codigo += ALFABETO[hash % ALFABETO.length]
    hash = Math.floor(hash / ALFABETO.length)
  }
  return codigo
}

export type ComandoDoGestor =
  | { tipo: 'aprovar'; codigo: string | null }
  | { tipo: 'descartar'; codigo: string | null }
  | { tipo: 'editar'; codigo: string | null; texto: string }
  | { tipo: 'liberar' }

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

const CODIGO = '(?:\\s+#?([a-z0-9]{4}))?'
const FIM = '\\s*[.!]*$'
const APROVAR = new RegExp(
  `^(?:ok|okay|sim|aprovar|aprovo|aprovado|aprova|pode enviar|pode mandar|enviar|envia|manda)${CODIGO}${FIM}`,
)
const DESCARTAR = new RegExp(
  `^(?:nao|descartar|descarta|descartado|recusar|recusa|recuso|recusado)${CODIGO}${FIM}`,
)
const EDITAR = /^editar(?:\s+#?([a-z0-9]{4}))?\s*[:-]\s*([\s\S]+)$/i
const LIBERAR = /^liberar(?:\s+o)?(?:\s+agente)?\s*[.!]*$/

/**
 * Lê a mensagem do gestor. Só a mensagem inteira vale como comando ("ok", "ok K7Q2", "não",
 * "editar K7Q2: novo texto", "liberar"); qualquer outra coisa é `null` e segue o caminho de
 * sempre. O texto editado mantém a escrita original.
 */
export function lerComandoDoGestor(texto: string): ComandoDoGestor | null {
  const limpo = normalizar(texto)
  if (!limpo) return null
  const codigo = (m: RegExpMatchArray) => (m[1] ? m[1].toUpperCase() : null)
  const aprovar = limpo.match(APROVAR)
  if (aprovar) return { tipo: 'aprovar', codigo: codigo(aprovar) }
  const descartar = limpo.match(DESCARTAR)
  if (descartar) return { tipo: 'descartar', codigo: codigo(descartar) }
  if (LIBERAR.test(limpo)) return { tipo: 'liberar' }
  // A edição é lida no texto original (sem tirar acento nem caixa).
  const editar = texto.trim().match(EDITAR)
  if (editar) {
    const novo = editar[2].trim()
    if (!novo) return null
    return { tipo: 'editar', codigo: codigo(editar), texto: novo }
  }
  return null
}

/** Problema do texto editado pelo gestor, ou `null`. */
export function problemaDaEdicao(texto: string): string | null {
  const limpo = texto.trim()
  if (!limpo) return 'Escreva o texto que vai ao lead.'
  if (limpo.length > TAMANHO_MAXIMO_DA_EDICAO)
    return `O texto passou de ${TAMANHO_MAXIMO_DA_EDICAO} caracteres.`
  return null
}

function trecho(texto: string): string {
  const limpo = texto.replace(/\s+/g, ' ').trim()
  return limpo.length > TRECHO_NO_AVISO ? `${limpo.slice(0, TRECHO_NO_AVISO - 1)}…` : limpo
}

export interface DadosDoAvisoDeAprovacao {
  empresa: string
  /** Última mensagem do lead (ou `null`, se não houver texto). */
  mensagemDoLead: string | null
  proposta: string
  codigo: string
  /** 1 no primeiro aviso; depois, o número do lembrete mais um. */
  numero: number
  /** Conversas já aprovadas do agente, de 20. */
  aprovadas: number
  /** Endereço da aba de aprovação no painel. */
  link: string
  /** Resposta, despedida de uma recusa (a conversa já foi encerrada) ou fala de passagem. */
  tipo: TipoDaAprovacao
}

/** O aviso ao gestor de uma resposta esperando aprovação (e cada lembrete de 15 em 15 minutos). */
export function textoDoAvisoDeAprovacao(dados: DadosDoAvisoDeAprovacao): string {
  const titulo =
    dados.numero > 1
      ? `Lembrete: resposta do agente ainda esperando você (${dados.aprovadas} de 20 conversas aprovadas)`
      : `Resposta do agente esperando você (${dados.aprovadas} de 20 conversas aprovadas)`
  return [
    titulo,
    '',
    `Empresa: ${dados.empresa}`,
    ...(dados.mensagemDoLead ? [`O lead escreveu: "${trecho(dados.mensagemDoLead)}"`] : []),
    dados.tipo === 'despedida'
      ? `O lead recusou. O agente quer se despedir: "${trecho(dados.proposta)}"`
      : dados.tipo === 'passagem'
        ? `O agente vai passar a conversa para a pessoa responsável e quer dizer antes: "${trecho(dados.proposta)}"`
        : `O agente quer responder: "${trecho(dados.proposta)}"`,
    '',
    `Responda "ok ${dados.codigo}" para enviar, "editar ${dados.codigo}: novo texto" para enviar outro texto ou "não ${dados.codigo}" para descartar.`,
    `Ou decida no painel: ${dados.link}`,
  ].join('\n')
}

/** Resposta ao gestor depois do comando. */
export function textoDaConfirmacaoAoGestor(
  resultado:
    | { tipo: 'aprovada' | 'editada' | 'descartada'; empresa: string }
    | { tipo: 'liberado' }
    | { tipo: 'sem_pendente' }
    | { tipo: 'codigo_desconhecido'; codigo: string }
    | { tipo: 'varias'; codigos: string[] }
    | { tipo: 'confirme_o_codigo'; codigo: string },
): string {
  switch (resultado.tipo) {
    case 'aprovada':
      return `Aprovada. A resposta vai para ${resultado.empresa}.`
    case 'editada':
      return `Combinado. O seu texto vai para ${resultado.empresa}.`
    case 'descartada':
      return `Descartada. Nada vai para ${resultado.empresa}.`
    case 'liberado':
      return 'Agente liberado. As próximas respostas saem sem pedir aprovação.'
    case 'sem_pendente':
      return 'Não há resposta esperando aprovação agora.'
    case 'codigo_desconhecido':
      return `Não achei resposta esperando com o código ${resultado.codigo}.`
    case 'varias':
      return `Há ${resultado.codigos.length} respostas esperando. Diga qual, com o código: ${resultado.codigos.map((c) => `"ok ${c}"`).join(', ')}.`
    case 'confirme_o_codigo':
      // A pendente que está lá não é a que o gestor viu no último aviso (chegou depois dele).
      return `Chegou uma resposta nova depois do último aviso. Para decidir essa, mande com o código: "ok ${resultado.codigo}", "editar ${resultado.codigo}: novo texto" ou "não ${resultado.codigo}".`
  }
}

/**
 * Aviso ao gestor de que a resposta que ele aprovou não saiu: a conversa mudou entre a proposta e
 * a decisão (o lead escreveu de novo, alguém assumiu, o contato pediu para não receber mensagens).
 */
export function textoDaRespostaQueNaoSaiu(empresa: string): string {
  return `A resposta aprovada para ${empresa} não foi enviada: a conversa mudou antes do envio (o lead escreveu de novo, alguém assumiu ou o contato pediu para não receber mensagens). Nada saiu.`
}
