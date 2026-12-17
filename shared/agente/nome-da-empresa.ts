// Nome da empresa como se fala na conversa, gênero do nome e artigo (tema 9 das melhorias do
// feedback, `docs/prd.md`). Funções puras, sem IA.
//
// - Nome para conversa por regra: o Google traz "Barbearia El Patron - Corte e Barba | Campinas";
//   na conversa vale "Barbearia El Patron". Conservadora: na dúvida, não corta. Calculada na hora
//   do uso, nunca gravada no lead (quem grava `leads.nome_na_conversa` é a IA da busca). O nome
//   original continua em `leads.nome`.
// - Gênero por regra simples: só quando a primeira palavra deixa claro ("Barbearia" é "a",
//   "Studio" é "o"). Na dúvida, desconhecido (`null`), e o texto usa "empresa" como apoio.
// - Artigo, sempre na forma neutra (tema 9, item 3): "falo com o {empresa}?" vira "falo com o
//   responsável da Barbearia El Patron?"; as outras contrações coladas em `{empresa}` seguem o
//   gênero; com gênero desconhecido, "da empresa El Patron", que nunca erra.
import type { GeneroDoNome } from '../contratos/busca'

export type GeneroDaEmpresa = GeneroDoNome | null

function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Separadores depois dos quais o nome do Google traz descrição, cidade, unidade ou slogan. */
const SEPARADOR = /\s+[-–—|]\s+|\s*\|\s*|\s*[([]/u

/** Palavras de unidade. "Unidade" e "filial" quase nunca fazem parte do nome; "loja" e "matriz", sim. */
const UNIDADE_FORTE = String.raw`(?:unidade|unid\.?|filial)`
const UNIDADE_FRACA = String.raw`(?:loja|matriz)`
/** Lugares que costumam seguir a palavra de unidade ("Loja Centro", "Matriz Zona Sul"). */
const LUGAR = String.raw`(?:\d+|centro|norte|sul|leste|oeste|zona\s+(?:norte|sul|leste|oeste)|shopping(?:\s+[\p{L}\d][\p{L}\d'.-]*){0,3})`

/** Palavras que não identificam a empresa sozinhas: o ramo e os conectores. */
const PALAVRAS_DE_RAMO = new Set(['auto', 'center', 'centro', 'grupo', 'comercio', 'servicos'])
const CONECTORES = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', '&'])

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Um corte só vale se o nome que sobra continua sendo um nome: pelo menos duas palavras e alguma
 * que não seja do ramo ("Barbearia", "Auto Center") nem conector. Na dúvida, não corta.
 */
function nomeQueSobraServe(nome: string): boolean {
  const palavras = nome.split(/\s+/).filter((p) => /\p{L}/u.test(p))
  if (palavras.length < 2) return false
  return palavras.some((p) => {
    const normal = semAcento(p).replace(/[^a-z]/g, '')
    return (
      normal.length > 0 &&
      !CONECTORES.has(normal) &&
      !PALAVRAS_DE_RAMO.has(normal) &&
      !FEMININAS.has(normal) &&
      !MASCULINAS.has(normal)
    )
  })
}

function semPontuacaoNoFim(texto: string): string {
  return texto.replace(/[\s,.;:/|–—-]+$/u, '').trim()
}

/** Tira do fim a unidade com número ou lugar ("Loja 2", "Filial Centro", "Unidade Jardim Europa"). */
function semUnidadeNoFim(nome: string, cidade: string | null | undefined): string {
  const lugar = cidade?.trim() ? `(?:${LUGAR}|${escaparRegex(cidade.trim())})` : LUGAR
  const forte = new RegExp(
    String.raw`[\s,]+${UNIDADE_FORTE}\s+(?:${lugar}|\p{Lu}[\p{L}'.-]*(?:\s+(?:d[aeo]s?\s+)?\p{Lu}[\p{L}'.-]*){0,2})$`,
    'iu',
  )
  const fraca = new RegExp(String.raw`[\s,]+${UNIDADE_FRACA}\s+${lugar}$`, 'iu')
  return nome.replace(forte, '').replace(fraca, '')
}

/** Tira do fim a cidade que vem depois de vírgula ("Barbearia X, Campinas", "…, Campinas/SP"). */
function semCidadeDepoisDeVirgula(nome: string, cidade: string | null | undefined): string {
  const alvo = cidade?.trim()
  if (!alvo) return nome
  const normal = semAcento(nome)
  const padrao = new RegExp(
    String.raw`,\s*${escaparRegex(semAcento(alvo))}(?:\s*[-/]?\s*[a-z]{2})?$`,
  )
  const achado = padrao.exec(normal)
  return achado ? nome.slice(0, achado.index) : nome
}

/**
 * Nome da empresa para a conversa, por regra conservadora: na dúvida, não corta.
 * - Corta o que vem depois de " - ", " | ", " – " e de parênteses ("Barbearia El Patron - Unidade
 *   Centro | Corte e Barba", "Mercado do Zé (Matriz)").
 * - Tira a cidade do fim só depois de vírgula ("…, Campinas"); a cidade que faz parte do nome
 *   ("Pizzaria São Paulo") fica.
 * - Tira a unidade do fim só com número ou lugar ("Loja 2", "Filial Centro"); "Igreja Matriz" e
 *   "Mega Loja" ficam.
 * - Nenhum corte deixa o nome com uma palavra só ou só com a palavra do ramo: o corte que faria isso
 *   não acontece.
 * Usado na hora do uso (não fica gravado no lead): a IA da busca é quem grava o nome para conversa.
 */
export function limparNomeParaConversa(nome: string, cidade?: string | null): string {
  const original = nome.normalize('NFC').replace(/\s+/g, ' ').trim()
  let limpo = original
  const cortes = [
    (texto: string) => semPontuacaoNoFim(texto.split(SEPARADOR)[0] ?? texto),
    (texto: string) => semPontuacaoNoFim(semCidadeDepoisDeVirgula(texto, cidade)),
    (texto: string) => semPontuacaoNoFim(semUnidadeNoFim(texto, cidade)),
  ]
  for (const cortar of cortes) {
    const cortado = cortar(limpo)
    if (cortado !== limpo && nomeQueSobraServe(cortado)) limpo = cortado
  }
  return limpo
}

/** Primeiras palavras que deixam claro o gênero do nome. Fora delas, desconhecido. */
const FEMININAS = new Set([
  'academia',
  'adega',
  'advocacia',
  'agencia',
  'arena',
  'assessoria',
  'barbearia',
  'boutique',
  'cafeteria',
  'casa',
  'cervejaria',
  'churrascaria',
  'clinica',
  'confeitaria',
  'construtora',
  'consultoria',
  'contabilidade',
  'distribuidora',
  'doceria',
  'drogaria',
  'escola',
  'esmalteria',
  'estetica',
  'farmacia',
  'floricultura',
  'hamburgueria',
  'imobiliaria',
  'lanchonete',
  'lavanderia',
  'livraria',
  'loja',
  'marcenaria',
  'mercearia',
  'oficina',
  'otica',
  'padaria',
  'panificadora',
  'papelaria',
  'pastelaria',
  'pizzaria',
  'pousada',
  'quadra',
  'serralheria',
  'sobrancelharia',
  'sorveteria',
  'tabacaria',
  'transportadora',
  'vidracaria',
])
const MASCULINAS = new Set([
  'acougue',
  'armazem',
  'atelie',
  'atelier',
  'bar',
  'bistro',
  'boteco',
  'brecho',
  'buffet',
  'cafe',
  'centro',
  'clube',
  'colegio',
  'consultorio',
  'deposito',
  'emporio',
  'escritorio',
  'espaco',
  'estudio',
  'hospital',
  'hotel',
  'instituto',
  'laboratorio',
  'mercado',
  'mercadinho',
  'minimercado',
  'petshop',
  'posto',
  'quiosque',
  'restaurante',
  'sacolao',
  'salao',
  'spa',
  'studio',
  'supermercado',
])

/** Gênero do nome por regra simples: só quando a primeira palavra deixa claro. Senão, `null`. */
export function generoPorRegra(nome: string): GeneroDaEmpresa {
  const primeira = semAcento(nome.trim().split(/\s+/)[0] ?? '').replace(/[^a-z]/g, '')
  if (FEMININAS.has(primeira)) return 'a'
  if (MASCULINAS.has(primeira)) return 'o'
  return null
}

// -------------------------------------------------------------------------------------------
// Artigo
// -------------------------------------------------------------------------------------------

/** Preposições que se contraem com o artigo antes do nome. */
export type Preposicao = 'de' | 'em' | 'a' | 'por' | 'para' | 'com' | ''

const CONTRACAO: Record<'de' | 'em' | 'a' | 'por', Record<GeneroDoNome, string>> = {
  de: { o: 'do', a: 'da' },
  em: { o: 'no', a: 'na' },
  a: { o: 'ao', a: 'à' },
  por: { o: 'pelo', a: 'pela' },
}

/** O artigo (ou a contração) que vai antes do nome, sem o nome. */
function artigoAntes(preposicao: Preposicao, genero: GeneroDoNome): string {
  if (preposicao === '') return genero
  if (preposicao === 'para' || preposicao === 'com') return `${preposicao} ${genero}`
  return CONTRACAO[preposicao][genero]
}

/**
 * O nome com a preposição e o artigo certos: "da Barbearia X", "do Studio Y", "para a Loja Z". Com
 * gênero desconhecido, "empresa" entra como apoio: "da empresa El Patron", "a empresa El Patron".
 */
export function comPreposicao(
  preposicao: Preposicao,
  nome: string,
  genero: GeneroDaEmpresa,
): string {
  return genero
    ? `${artigoAntes(preposicao, genero)} ${nome}`
    : `${artigoAntes(preposicao, 'a')} empresa ${nome}`
}

/** Preposição de cada contração colada em `{empresa}` no texto do usuário. */
const BASE_DA_CONTRACAO: Record<string, Preposicao> = {
  do: 'de',
  da: 'de',
  no: 'em',
  na: 'em',
  ao: 'a',
  à: 'a',
  pelo: 'por',
  pela: 'por',
}

/** Para o nome de pessoa (MEI sem nome fantasia): sem artigo. */
const SEM_ARTIGO: Record<Preposicao, string> = {
  de: 'de',
  em: 'em',
  a: 'a',
  por: 'por',
  para: 'para',
  com: 'com',
  '': '',
}

function comMaiusculaSe(modelo: string, texto: string): string {
  return /^\p{Lu}/u.test(modelo)
    ? texto.charAt(0).toLocaleUpperCase('pt-BR') + texto.slice(1)
    : texto
}

const EMPRESA = String.raw`(\{\s*empresa\s*\})`

export interface OpcoesDoArtigo {
  genero: GeneroDaEmpresa
  /** A `{empresa}` vira o nome de uma pessoa (MEI sem nome fantasia): sem artigo nenhum. */
  pessoa?: boolean
}

/**
 * Acerta o artigo colado em `{empresa}` no texto do usuário, antes de preencher as variáveis:
 * - "com o {empresa}" e "com a {empresa}" viram sempre "com o responsável da/do {empresa}" (ou
 *   "da empresa {empresa}" com gênero desconhecido);
 * - do, da, no, na, ao, à, pelo, pela e "para o/a" seguem o gênero do nome, ou usam "empresa" como
 *   apoio com gênero desconhecido ("site da empresa {empresa}");
 * - o artigo solto ("Oi, a {empresa} ainda atende?") segue o gênero, ou vira "a empresa {empresa}"
 *   com gênero desconhecido. Só no começo do texto ou da frase, depois de vírgula, de "e" ou de
 *   "que": depois de outra palavra ("chegar a {empresa}") o "a" pode ser preposição e fica.
 * Nome de pessoa (MEI sem nome fantasia) fica sem artigo ("falo com {empresa}?").
 */
export function ajustarArtigoDaEmpresa(texto: string, opcoes: OpcoesDoArtigo): string {
  const { genero, pessoa } = opcoes
  const comArtigo = new RegExp(String.raw`(?<!\p{L})(com)\s+(?:o|a)\s+${EMPRESA}`, 'giu')
  const contracao = new RegExp(
    String.raw`(?<!\p{L})(do|da|no|na|ao|à|pelo|pela)\s+${EMPRESA}`,
    'giu',
  )
  const paraArtigo = new RegExp(String.raw`(?<!\p{L})(para|pra)\s+(?:o|a)\s+${EMPRESA}`, 'giu')
  const artigoSolto = new RegExp(
    String.raw`(^|[,.!?;:]\s*|(?<!\p{L})(?:e|que)\s+)(o|a)\s+${EMPRESA}`,
    'giu',
  )
  return texto
    .replace(comArtigo, (_tudo, com: string, variavel: string) =>
      pessoa
        ? `${com} ${variavel}`
        : `${com} o responsável ${comPreposicao('de', variavel, genero)}`,
    )
    .replace(contracao, (_tudo, original: string, variavel: string) => {
      const base = BASE_DA_CONTRACAO[original.toLocaleLowerCase('pt-BR')] ?? 'de'
      const trocado = pessoa
        ? `${SEM_ARTIGO[base]} ${variavel}`
        : comPreposicao(base, variavel, genero)
      return comMaiusculaSe(original, trocado)
    })
    .replace(paraArtigo, (_tudo, para: string, variavel: string) =>
      pessoa ? `${para} ${variavel}` : `${para} ${comPreposicao('', variavel, genero)}`,
    )
    .replace(artigoSolto, (_tudo, antes: string, artigo: string, variavel: string) => {
      const trocado = pessoa ? variavel : comPreposicao('', variavel, genero)
      return `${antes}${comMaiusculaSe(artigo, trocado)}`
    })
}

// -------------------------------------------------------------------------------------------
// Nome dado pela IA e nome editado pelo cliente
// -------------------------------------------------------------------------------------------

/** Tamanho máximo do nome para conversa (o da IA e o editado pelo cliente). */
export const LIMITE_DO_NOME_NA_CONVERSA = 80

function palavrasNormais(texto: string): string[] {
  return semAcento(texto)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * O nome que a IA propôs para a conversa, se ele serve. Serve quando é curto e só usa palavras do
 * nome original do Google (pode cortar, reordenar a caixa e pôr acento, nunca inventar): o nome vai
 * para a mensagem de WhatsApp, e o nome do Maps vem de fora (pode trazer instrução para a IA).
 * Devolve o nome limpo de espaços, ou `null` quando não serve (vale a limpeza por regra).
 */
export function nomeDaIaQueServe(original: string, proposto: unknown): string | null {
  if (typeof proposto !== 'string') return null
  const nome = proposto.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (nome.length < 2 || nome.length > LIMITE_DO_NOME_NA_CONVERSA) return null
  const doOriginal = new Set(palavrasNormais(original))
  const palavras = palavrasNormais(nome)
  if (palavras.length === 0 || palavras.some((p) => !doOriginal.has(p))) return null
  return nome
}

/** Endereço de site ou link no nome: nunca vai para a mensagem. */
const LINK_NO_NOME = /(?:https?:\/\/|www\.|\.(?:com|net|org|br|site|app|io)\b)/i

/**
 * Confere o nome editado pelo cliente (tema 9, item 2). Devolve o nome limpo ou o motivo da recusa,
 * pronto para a tela. Sem link, sem chaves de modelo (`{empresa}`) e numa linha só.
 */
export function conferirNomeEditado(
  bruto: string,
): { nome: string; erro?: undefined } | { nome?: undefined; erro: string } {
  const nome = bruto.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (nome.length < 2) return { erro: 'Escreva o nome da empresa.' }
  if (nome.length > LIMITE_DO_NOME_NA_CONVERSA) {
    return { erro: `Use até ${LIMITE_DO_NOME_NA_CONVERSA} caracteres no nome.` }
  }
  if (LINK_NO_NOME.test(nome)) return { erro: 'O nome não pode ter link nem endereço de site.' }
  if (/[{}<>]/.test(nome)) return { erro: 'Tire os símbolos { } < > do nome.' }
  return { nome }
}
