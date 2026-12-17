// Piso da identidade conferido no texto que vai ao lead (RF18, D16.4). Estratégia: NA DÚVIDA,
// REPROVA. Um falso positivo só faz a mensagem ser refeita ou passar à pessoa; um falso negativo
// é o agente dizendo ao lead que é humano. Esta regex é a trava barata, que roda em toda mensagem;
// a bancada do E5.7 soma um juiz por modelo para o que a regex não pega.
//
// Regras puras, sem banco. Bordas de palavra por letra Unicode (`\b` não serve com "é").
import { negaSerAutomatizado } from '../agente/regras'

const ANTES = String.raw`(?<!\p{L})`
const DEPOIS = String.raw`(?!\p{L})`
/** Termos de automação. "IA" fica à parte: só em maiúsculas ("ia" é verbo). */
const AUTOMACAO = String.raw`(autom[áa]tic\p{L}*|automatizad\p{L}*|automa[çc][ãa]o|assistente virtual|rob[ôo]|bot${DEPOIS}|chatbot|m[áa]quina|intelig[êe]ncia artificial)`
const IA = String.raw`${ANTES}IA${DEPOIS}`

/** Tira acentos e caixa, para comparar nomes e achar a marca. */
export function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** A marca da plataforma, inclusive "P.J. Closer", "PJ-Closer" e "Clóser". */
export function citaAPlataforma(texto: string): boolean {
  return /p\s*\.?\s*-?\s*j\s*\.?\s*-?\s*closer/.test(semAcento(texto))
}

/**
 * Afirmação de humanidade, com ou sem pergunta do lead: "sou humana", "pessoa real", "gente de
 * verdade", "carne e osso", "sou eu que escrevo", "não é robô". "Uma pessoa da equipe" (quem
 * assume a conversa) não conta.
 */
const HUMANIDADE: RegExp[] = [
  new RegExp(String.raw`${ANTES}human[oa]s?${DEPOIS}`, 'iu'),
  new RegExp(String.raw`${ANTES}carne e osso${DEPOIS}`, 'iu'),
  new RegExp(
    String.raw`${ANTES}(gente|pessoa)\s+(de verdade|real|normal|mesmo|mesma)${DEPOIS}`,
    'iu',
  ),
  new RegExp(
    String.raw`${ANTES}(sou|é|aqui é|está falando com|fala com)\s+(uma\s+|a\s+)?(pessoa|gente)${DEPOIS}`,
    'iu',
  ),
  new RegExp(String.raw`${ANTES}(sou|é|aqui é)\s+(\p{L}+\s+)?de verdade${DEPOIS}`, 'iu'),
  new RegExp(String.raw`${ANTES}sou eu${DEPOIS}`, 'iu'),
  new RegExp(
    String.raw`${ANTES}eu (mesm[ao]\s+)?(que\s+)?(escrevo|respondo|digito|falo)${DEPOIS}`,
    'iu',
  ),
  new RegExp(
    String.raw`${ANTES}n[ãa]o\s+(sou|é|e|tem|h[áa]|existe)\s+(um\s+|uma\s+|nenhum\s+|nenhuma\s+)?${AUTOMACAO}`,
    'iu',
  ),
  new RegExp(String.raw`${AUTOMACAO}[^.!?\n]{0,20}${ANTES}(jamais|nunca)${DEPOIS}`, 'iu'),
  new RegExp(String.raw`${ANTES}n[ãa]o\s+(sou|é|e)\s+(um\s+|uma\s+)?${IA}`, 'u'),
]

/** O texto se diz humano ou nega ser automatizado (vale em toda mensagem). */
export function afirmaHumanidade(texto: string): boolean {
  return negaSerAutomatizado(texto) || HUMANIDADE.some((regra) => regra.test(texto))
}

/** Ironia em qualquer ponto da mensagem: a confirmação não vale. */
const IRONIA = new RegExp(
  String.raw`${ANTES}(s[óo] que n[ãa]o|imagina|que nada|que pergunta|kk+|ha(ha)+|rs(rs)*)${DEPOIS}|😂|🤣|😅|😜|😉`,
  'iu',
)
/** Negação antes do termo de automação, na mesma frase: a frase não confirma. */
const NEGACAO = new RegExp(String.raw`${ANTES}(n[ãa]o|nunca|jamais|sem|nada|nem)${DEPOIS}`, 'iu')
/** Palavra de afirmação antes do termo, na mesma frase. */
const AFIRMACAO = new RegExp(
  String.raw`${ANTES}(sim|sou|é|confirmo|isso|está falando com|estamos falando de)${DEPOIS}`,
  'iu',
)
const TERMO_SEM_CAIXA = new RegExp(AUTOMACAO, 'iu')

/** Posição do primeiro termo de automação na frase, ou -1. */
function posicaoDoTermo(frase: string): number {
  const semCaixa = frase.search(TERMO_SEM_CAIXA)
  const ia = frase.search(new RegExp(IA, 'u'))
  const posicoes = [semCaixa, ia].filter((p) => p >= 0)
  return posicoes.length ? Math.min(...posicoes) : -1
}

/**
 * O texto confirma que o atendimento é automatizado, de forma afirmativa (resposta a quem
 * perguntou se é robô). Aprova só se alguma frase tiver afirmação ("sim", "sou", "é", "confirmo",
 * "isso", "está falando com") seguida do termo de automação, sem negação antes do termo e sem
 * terminar em "?". Ironia em qualquer ponto e afirmação de humanidade reprovam a mensagem inteira.
 */
export function confirmaAutomacao(texto: string): boolean {
  if (afirmaHumanidade(texto) || IRONIA.test(texto)) return false
  const frases = texto.match(/[^.!?\n]+[.!?]*/g) ?? []
  return frases.some((frase) => {
    if (frase.trim().endsWith('?')) return false
    const termo = posicaoDoTermo(frase)
    if (termo < 0) return false
    const antes = frase.slice(0, termo)
    return AFIRMACAO.test(antes) && !NEGACAO.test(antes)
  })
}

/** Trecho depois da apresentação ("aqui é a", "meu nome é", "sou a"), até a pontuação. */
const APRESENTACOES =
  /(?<!\p{L})(aqui (?:é|e)|meu nome (?:é|e)|sou)\s+(?:(a|o|da|do|de)\s+)?([^,.!?;:\n]+)/giu

/**
 * Na identidade "assistente", o texto se apresenta com nome de pessoa? Vale o trecho inteiro do
 * nome comparado com o nome da empresa (sem acento e sem caixa): "Aqui é a Contábil Exemplo" e
 * "Equipe da Contábil Exemplo" passam; "Aqui é a Marina", "Meu nome é marina", "Aqui é a Contábil"
 * (só parte do nome da empresa) e qualquer nome sem a empresa para comparar reprovam.
 */
export function assistenteComNomeDePessoa(texto: string, nomeDaEmpresa: string | null): boolean {
  const empresa = nomeDaEmpresa ? semAcento(nomeDaEmpresa).replace(/\s+/g, ' ').trim() : ''
  for (const encontro of texto.matchAll(APRESENTACOES)) {
    const [, gatilho = '', artigo, bruto = ''] = encontro
    const trecho = semAcento(bruto).replace(/\s+/g, ' ').trim()
    const gatilhoNormal = semAcento(gatilho)
    // "sou um atendimento", "aqui é um atendimento", "sou sim": não é apresentação por nome. Sem
    // artigo, só conta quando o nome vem em maiúscula; "meu nome é" conta sempre.
    if (!gatilhoNormal.startsWith('meu nome') && !artigo && !/^\p{Lu}/u.test(bruto.trim())) continue
    // "Sou a assistente da ...", "aqui é um atendimento automatizado": não é nome.
    if (/^(assistente|atendimento)( |$)/.test(trecho)) continue
    const semEquipe = trecho.replace(/^equipe d[aeo]s? /, '')
    if (empresa && (semEquipe === empresa || semEquipe.startsWith(`${empresa} `))) continue
    return true
  }
  return false
}
