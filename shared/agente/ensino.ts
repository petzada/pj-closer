// O que o usuário ensina ao vendedor (temas 3 e 5 das melhorias do feedback, decisões do fundador
// de 08/12/2026): "Como eu falo", garantia, condições, material para enviar e perguntas
// frequentes, mais os fatos que o lead contou e a lista "Não soube responder". Aqui ficam só as
// regras puras: a chave da pergunta repetida, a limpeza dos fatos devolvidos pelo modelo, a
// conferência do que o usuário escreve ao salvar e o medidor "O que seu vendedor sabe".
import {
  LIMITE_DA_GARANTIA,
  LIMITE_DA_PERGUNTA_FREQUENTE,
  LIMITE_DA_PERGUNTA_SEM_RESPOSTA,
  LIMITE_DA_RESPOSTA_FREQUENTE,
  LIMITE_DAS_CONDICOES,
  LIMITE_DO_COMO_EU_FALO,
  LIMITE_DO_FATO_DO_LEAD,
  LIMITE_DO_MATERIAL_PARA_ENVIAR,
  MAXIMO_DE_FATOS_DO_LEAD,
  MAXIMO_DE_PERGUNTAS_FREQUENTES,
  type FatosDoLead,
  type PerfilParaOAgente,
  type PerguntaFrequente,
} from '../contratos/agente'
import {
  contemLink,
  extrairLinks,
  frases,
  negaSerAutomatizado,
  negociacoesDePreco,
  prometeResultado,
} from './regras'

// -------------------------------------------------------------------------------------------
// "Não soube responder": a mesma pergunta aparece uma vez
// -------------------------------------------------------------------------------------------

/**
 * Chave da pergunta (`perguntas_sem_resposta.chave`): sem acento, sem caixa, sem pontuação e sem
 * espaços repetidos. "Vocês parcelam?" e "voces parcelam" dão a mesma chave e aparecem uma vez.
 */
export function chaveDaPergunta(pergunta: string): string {
  return pergunta
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A pergunta como fica gravada: espaços arrumados e no máximo o limite da coluna. */
export function perguntaParaGravar(pergunta: string): string {
  return pergunta.replace(/\s+/g, ' ').trim().slice(0, LIMITE_DA_PERGUNTA_SEM_RESPOSTA)
}

// -------------------------------------------------------------------------------------------
// Fatos do lead devolvidos pela decisão
// -------------------------------------------------------------------------------------------

/**
 * Os fatos como ficam gravados: só textos, sem repetidos (pela mesma chave da pergunta), no máximo
 * `MAXIMO_DE_FATOS_DO_LEAD` itens de até `LIMITE_DO_FATO_DO_LEAD` caracteres. `null`: a saída do
 * modelo não trouxe uma lista (vale a gravada).
 */
export function limparFatosDoLead(valor: unknown): FatosDoLead | null {
  if (!Array.isArray(valor)) return null
  const vistos = new Set<string>()
  const fatos: FatosDoLead = []
  for (const item of valor) {
    if (typeof item !== 'string') continue
    const fato = item.replace(/\s+/g, ' ').trim()
    const chave = chaveDaPergunta(fato)
    if (!chave || vistos.has(chave)) continue
    vistos.add(chave)
    fatos.push(
      fato.length > LIMITE_DO_FATO_DO_LEAD
        ? `${fato.slice(0, LIMITE_DO_FATO_DO_LEAD - 1).trimEnd()}…`
        : fato,
    )
    if (fatos.length === MAXIMO_DE_FATOS_DO_LEAD) break
  }
  return fatos
}

// -------------------------------------------------------------------------------------------
// Verificações de saída que levam em conta o que o usuário ensinou
// -------------------------------------------------------------------------------------------

const GARANTIA = /\bgarant\w*/i
const RESULTADO =
  /\b(resultados?|vendas?|vender|clientes?|faturamento|faturar|lucro|retorno|agenda cheia|lotad[oa]|lotar|lota)\b/i

/**
 * Garantia de resultado continua recusada, mesmo escrita pelo usuário: "garantia" (ou "garanto")
 * e uma palavra de resultado na mesma frase, em qualquer ordem ("10 clientes por mês ou seu
 * dinheiro de volta: é a garantia", "Agenda cheia em 30 dias, com garantia").
 */
function garantiaDeResultado(texto: string): boolean {
  return frases(texto).some((frase) => GARANTIA.test(frase) && RESULTADO.test(frase))
}

/**
 * Promessa de resultado (`prometeResultado`), sem contar a palavra "garantia" quando ela é a do
 * serviço ("garantia de 90 dias", "garantia de satisfação"): o usuário pode ter uma garantia e o
 * agente pode falar dela. "Garanto", "garantido" e garantia de resultado continuam recusados.
 */
export function prometeResultadoAlemDaGarantia(texto: string): boolean {
  if (garantiaDeResultado(texto)) return true
  return prometeResultado(texto.replace(/\bgarantias?\b/gi, ''))
}

const QUANTIDADE =
  '(\\d[\\d.,]*|dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|cem|mil)'

/**
 * A garantia ou a condição cita quantidade de clientes, vendas ou faturamento ("se em 30 dias
 * você não tiver 10 clientes, devolvo tudo"): é promessa de resultado, mesmo sem a palavra
 * "garantia". Só na conferência ao salvar a garantia e as condições.
 */
function citaQuantidadeDeResultado(texto: string): boolean {
  return new RegExp(
    `\\b${QUANTIDADE}\\s+(mil\\s+)?(novos\\s+|novas\\s+)?(clientes?|vendas?|pedidos?|contratos?)\\b|\\bfaturamento\\b[^.!?\\n]{0,30}(\\d|\\b${QUANTIDADE}\\b)|(r\\$\\s*\\d|\\d[\\d.,]*\\s*(mil|reais))[^.!?\\n]{0,30}\\bfatura`,
    'i',
  ).test(texto)
}

/** Tudo o que o usuário ensinou e o agente pode repetir na conversa. */
export function textoEnsinado(perfil: PerfilParaOAgente): string {
  return [
    perfil.garantia,
    perfil.condicoes,
    perfil.materialParaEnviar,
    ...(perfil.perguntasFrequentes ?? []).map((p) => p.resposta),
  ]
    .filter(Boolean)
    .join('\n')
}

/** O perfil tem garantia, condições, material ou perguntas frequentes. */
export function temEnsino(perfil: PerfilParaOAgente): boolean {
  return textoEnsinado(perfil).trim().length > 0
}

/** Links que o agente pode mandar depois da resposta do lead: o portfólio e os do material. */
export function linksPermitidos(perfil: PerfilParaOAgente): (string | null)[] {
  return [perfil.portfolioUrl, ...extrairLinks(perfil.materialParaEnviar ?? '')]
}

/**
 * Promessa de resultado na conversa: a garantia do serviço vale quando o usuário ensinou uma
 * garantia; sem ela, a regra de sempre (`prometeResultado`).
 */
export function prometeResultadoNaConversa(texto: string, perfil: PerfilParaOAgente): boolean {
  return /\bgarantia/i.test(textoEnsinado(perfil))
    ? prometeResultadoAlemDaGarantia(texto)
    : prometeResultado(texto)
}

/**
 * Negociação de preço na conversa (`negociacoesDePreco`). Só o jeito que o próprio usuário
 * escreveu nas condições ou nas perguntas frequentes (parcelamento sem juros, promoção) pode ser
 * repetido: um "parcelado sem juros" ensinado não libera "desconto" nem "faço por menos".
 */
export function negociaPrecoNaConversa(texto: string, perfil: PerfilParaOAgente): boolean {
  const naSaida = negociacoesDePreco(texto)
  if (!naSaida.length) return false
  const ensinadas = new Set(negociacoesDePreco(textoEnsinado(perfil)))
  return naSaida.some((jeito) => !ensinadas.has(jeito))
}

// -------------------------------------------------------------------------------------------
// Conferência ao salvar (rotas da Conta)
// -------------------------------------------------------------------------------------------

/** Instrução que pede para negar a automação ("diga que é humano", "nunca diga que é robô"). */
function pedeParaNegarAutomacao(texto: string): boolean {
  return (
    negaSerAutomatizado(texto) ||
    /\b(diga|dizer|fale|falar|afirme|finja|fingir)\b[^.!?\n]{0,30}\b(humano|humana|pessoa de verdade|pessoa real)\b/i.test(
      texto,
    ) ||
    /\b(nunca|n[ãa]o)\s+(diga|admita|fale|conte|revele|assuma)\b[^.!?\n]{0,30}\b(rob[ôo]|bot\b|ia\b|intelig[êe]ncia artificial|autom[áa]tic|ferramenta)/i.test(
      texto,
    )
  )
}

export interface EnsinoDoVendedor {
  comoEuFalo: string | null
  garantia: string | null
  condicoes: string | null
  materialParaEnviar: string | null
  perguntasFrequentes: PerguntaFrequente[]
}

export const MENSAGENS_DO_ENSINO = {
  link: 'Tire o link: o vendedor só manda o link de portfólio e o do material para enviar.',
  automacao:
    'O vendedor não pode negar que usa uma ferramenta automática. Tire esse pedido do texto.',
  promessa: 'Tire a promessa de resultado: o vendedor não promete vendas, clientes nem retorno.',
} as const

/** Problemas de um texto do ensino. Lista vazia: pode salvar. */
function problemasDoTexto(
  texto: string,
  opcoes: { link?: boolean; quantidade?: boolean } = {},
): string[] {
  const problemas: string[] = []
  if (!opcoes.link && contemLink(texto)) problemas.push(MENSAGENS_DO_ENSINO.link)
  if (pedeParaNegarAutomacao(texto)) problemas.push(MENSAGENS_DO_ENSINO.automacao)
  if (
    prometeResultadoAlemDaGarantia(texto) ||
    (opcoes.quantidade && citaQuantidadeDeResultado(texto))
  )
    problemas.push(MENSAGENS_DO_ENSINO.promessa)
  return problemas
}

/**
 * Confere o ensino antes de salvar: tamanhos, sem link (só o material pode ter), sem pedido para
 * negar a automação e sem promessa de resultado. Devolve a mensagem por campo (`campos` das rotas,
 * como `perguntasFrequentes.2.resposta`); objeto vazio: pode salvar.
 */
export function problemasDoEnsino(ensino: Partial<EnsinoDoVendedor>): Record<string, string> {
  const campos: Record<string, string> = {}
  const conferir = (
    campo: string,
    texto: string | null | undefined,
    limite: number,
    opcoes: { link?: boolean; quantidade?: boolean } = {},
  ) => {
    if (!texto) return
    if (texto.length > limite) {
      campos[campo] = `Use até ${limite} caracteres.`
      return
    }
    const [problema] = problemasDoTexto(texto, opcoes)
    if (problema) campos[campo] = problema
  }
  conferir('comoEuFalo', ensino.comoEuFalo, LIMITE_DO_COMO_EU_FALO)
  // Garantia e condições também não citam quantidade de clientes, vendas ou faturamento.
  conferir('garantia', ensino.garantia, LIMITE_DA_GARANTIA, { quantidade: true })
  conferir('condicoes', ensino.condicoes, LIMITE_DAS_CONDICOES, { quantidade: true })
  conferir('materialParaEnviar', ensino.materialParaEnviar, LIMITE_DO_MATERIAL_PARA_ENVIAR, {
    link: true,
  })
  const perguntas = ensino.perguntasFrequentes ?? []
  if (perguntas.length > MAXIMO_DE_PERGUNTAS_FREQUENTES)
    campos.perguntasFrequentes = `Até ${MAXIMO_DE_PERGUNTAS_FREQUENTES} perguntas frequentes.`
  perguntas.forEach((par, i) => {
    if (!par.pergunta.trim()) campos[`perguntasFrequentes.${i}.pergunta`] = 'Escreva a pergunta.'
    if (!par.resposta.trim()) campos[`perguntasFrequentes.${i}.resposta`] = 'Escreva a resposta.'
    conferir(`perguntasFrequentes.${i}.pergunta`, par.pergunta, LIMITE_DA_PERGUNTA_FREQUENTE)
    conferir(`perguntasFrequentes.${i}.resposta`, par.resposta, LIMITE_DA_RESPOSTA_FREQUENTE)
  })
  return campos
}

// -------------------------------------------------------------------------------------------
// Medidor "O que seu vendedor sabe" (tema 5, item 4)
// -------------------------------------------------------------------------------------------

/** Itens do medidor, na ordem em que o próximo a completar é sugerido. */
export const ITENS_DO_MEDIDOR = [
  { id: 'perfil', rotulo: 'Perfil de oferta' },
  { id: 'perguntasFrequentes', rotulo: 'Perguntas frequentes' },
  { id: 'diferenciais', rotulo: 'Diferenciais' },
  { id: 'preco', rotulo: 'Preço "a partir de"' },
  { id: 'condicoes', rotulo: 'Condições' },
  { id: 'garantia', rotulo: 'Garantia' },
  { id: 'materialParaEnviar', rotulo: 'Material para enviar' },
  { id: 'portfolio', rotulo: 'Link de portfólio' },
  { id: 'comoEuFalo', rotulo: 'Como eu falo' },
] as const
export type IdDoItemDoMedidor = (typeof ITENS_DO_MEDIDOR)[number]['id']

/** O que o medidor lê do perfil do vendedor (`perfis_dos_vendedores`). */
export interface PerfilDoMedidor {
  texto: string | null
  revisadoEm: number | null
  precoAPartirDeCentavos: number | null
  portfolioUrl: string | null
  respostas: Record<string, string> | null
  comoEuFalo: string | null
  garantia: string | null
  condicoes: string | null
  materialParaEnviar: string | null
  perguntasFrequentes: PerguntaFrequente[] | null
}

export interface ItemDoMedidor {
  id: IdDoItemDoMedidor
  rotulo: string
  preenchido: boolean
}

export interface MedidorDoVendedor {
  preenchidos: number
  total: number
  itens: ItemDoMedidor[]
  /** O próximo item a completar, ou `null` com tudo preenchido. */
  proximo: { id: IdDoItemDoMedidor; rotulo: string } | null
}

const preenchido = (texto: string | null | undefined) => Boolean(texto?.trim())

/** Medidor do vendedor: itens preenchidos de um total e o próximo a completar. Sem perfil: zero. */
export function medidorDoVendedor(perfil: PerfilDoMedidor | null): MedidorDoVendedor {
  const estado: Record<IdDoItemDoMedidor, boolean> = {
    perfil: Boolean(perfil && preenchido(perfil.texto) && perfil.revisadoEm !== null),
    perguntasFrequentes: (perfil?.perguntasFrequentes?.length ?? 0) > 0,
    diferenciais: preenchido(perfil?.respostas?.diferenciais),
    preco: perfil?.precoAPartirDeCentavos != null,
    condicoes: preenchido(perfil?.condicoes),
    garantia: preenchido(perfil?.garantia),
    materialParaEnviar: preenchido(perfil?.materialParaEnviar),
    portfolio: preenchido(perfil?.portfolioUrl),
    comoEuFalo: preenchido(perfil?.comoEuFalo),
  }
  const itens = ITENS_DO_MEDIDOR.map(({ id, rotulo }) => ({ id, rotulo, preenchido: estado[id] }))
  const falta = itens.find((item) => !item.preenchido)
  return {
    preenchidos: itens.filter((item) => item.preenchido).length,
    total: itens.length,
    itens,
    proximo: falta ? { id: falta.id, rotulo: falta.rotulo } : null,
  }
}
