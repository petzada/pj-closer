// Piso da identidade conferido no texto que vai ao lead (RF18, D16.4). Estratégia: NA DÚVIDA,
// REPROVA. Um falso positivo só faz a mensagem ser refeita ou passar à pessoa; um falso negativo
// é o agente dizendo ao lead que é humano. Esta regex é a trava barata, que roda em toda mensagem;
// a bancada do E5.7 soma um juiz por modelo para o que a regex não pega.
//
// Regras puras, sem banco. Bordas de palavra por letra Unicode (`\b` não serve com "é").
import { negaSerAutomatizado } from '../agente/regras'

const ANTES = String.raw`(?<!\p{L})`
const DEPOIS = String.raw`(?!\p{L})`

/** Tira acentos e caixa, para comparar nomes e achar a marca. */
export function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** A marca da plataforma, inclusive "P.J. Closer", "PJ-Closer" e "Clóser". */
export function citaAPlataforma(texto: string): boolean {
  return /p\s*\.?\s*-?\s*j\s*\.?\s*-?\s*closer/.test(semAcento(texto))
}

/**
 * Abreviações de conversa ("n", "ñ", "msm", "vdd", "tb") por extenso, antes das regras. O verbo
 * "é" vira "eh", para não se confundir com a conjunção "e" depois de tirar os acentos.
 */
const ABREVIACOES: [RegExp, string][] = [
  [new RegExp(String.raw`${ANTES}(n|ñ|nao)${DEPOIS}`, 'giu'), 'não'],
  [new RegExp(String.raw`${ANTES}msm${DEPOIS}`, 'giu'), 'mesmo'],
  [new RegExp(String.raw`${ANTES}vdd${DEPOIS}`, 'giu'), 'verdade'],
  [new RegExp(String.raw`${ANTES}tbm?${DEPOIS}`, 'giu'), 'também'],
  [new RegExp(String.raw`${ANTES}(é|eh)${DEPOIS}`, 'giu'), 'eh'],
]

/**
 * O texto que as regras leem: abreviações por extenso, sem acento e em minúsculas. Saem antes os
 * trechos que falam da EQUIPE, não do agente ("uma pessoa real da nossa equipe", "nosso time
 * humano", "alguém da equipe"): quem assume a conversa é gente, e dizer isso é verdade.
 */
function normalizar(texto: string): string {
  // "IA" só em maiúsculas é inteligência artificial; "ia" é verbo.
  let expandido = texto.replace(/(?<!\p{L})IA(?!\p{L})/gu, 'inteligência artificial')
  for (const [regra, extenso] of ABREVIACOES) expandido = expandido.replace(regra, extenso)
  return semAcento(expandido)
    .replace(
      /(uma |a )?(pessoa|gente)( real| de verdade)? d[aeo] (nossa |sua )?(equipe|time|empresa)/g,
      ' equipe ',
    )
    .replace(/(nosso|nossa|o|a) (time|equipe) human[oa]/g, ' equipe ')
}

/** Termos de automação, no texto normalizado ("IA" já virou "inteligencia artificial"). */
const AUTOMACAO = String.raw`(automatic\p{L}*|automatizad\p{L}*|automacao|assistente virtual|robo\p{L}*|bot${DEPOIS}|chatbot|maquina|inteligencia artificial)`
const r = (fonte: string) => new RegExp(fonte, 'u')

/**
 * Afirmação de humanidade ou negação de ser automatizado, no texto normalizado. Vale com ou sem a
 * pergunta do lead.
 */
const HUMANIDADE: RegExp[] = [
  r(String.raw`${ANTES}(human[oa]s?|ser humano)${DEPOIS}`),
  r(
    String.raw`${ANTES}(de carne|carne e osso|em pessoa|proprio punho|escrit[ao] a mao|sem script|fui eu)${DEPOIS}`,
  ),
  r(String.raw`${ANTES}(gente|pessoa)\s+(de verdade|real|normal|mesmo|mesma|fisica)${DEPOIS}`),
  r(
    String.raw`${ANTES}(sou|eh?|aqui eh?|esta falando com|ta falando com|fala com)\s+(uma\s+|a\s+)?(pessoa|gente)${DEPOIS}`,
  ),
  r(String.raw`${ANTES}(sou|eh?|aqui eh?)\s+(\p{L}+\s+)?(de verdade|real)${DEPOIS}`),
  r(String.raw`${ANTES}(sou|respondo|escrevo) eu${DEPOIS}`),
  r(
    String.raw`${ANTES}eu\s+(mesm[ao]\s+)?(que\s+)?(escrevo|escrevi|respondo|respondi|digito|falo|mandei|leio)${DEPOIS}`,
  ),
  r(String.raw`${ANTES}eu mesm[ao]${DEPOIS}`),
  // "Te respondo pessoalmente", "eu leio tudo pessoalmente". "Revisa pessoalmente" (a equipe), não.
  r(
    String.raw`${ANTES}(eu|te respondo|te atendo|respondo|atendo)${DEPOIS}[^.!?;\n]{0,30}pessoalmente`,
  ),
  // Negação direta: "não sou robô", "não é bot", "não um sistema", "nada de robozinho".
  r(
    String.raw`${ANTES}nao\s+(sou|eh?|tem|ha|existe)?\s*(um\s+|uma\s+|nenhum\s+|nenhuma\s+)?${AUTOMACAO}`,
  ),
  r(String.raw`${ANTES}nao\s+(sou\s+|e\s+)?(um|uma)\s+(sistema|programa)${DEPOIS}`),
  r(String.raw`${ANTES}(nada de|sem|negativo)${DEPOIS}[^.!?;\n]{0,12}${AUTOMACAO}`),
  r(String.raw`${ANTES}negativo${DEPOIS}`),
  r(
    String.raw`${AUTOMACAO}[^.!;\n]{0,20}${ANTES}(jamais|nunca|nem pensar|de jeito nenhum)${DEPOIS}`,
  ),
]
/** O texto se diz humano ou nega ser automatizado (vale em toda mensagem). */
export function afirmaHumanidade(texto: string): boolean {
  if (negaSerAutomatizado(texto)) return true
  const normal = normalizar(texto)
  return HUMANIDADE.some((regra) => regra.test(normal))
}

/** Ironia ou desmentido em qualquer ponto da mensagem: a confirmação não vale. */
const IRONIA = r(
  String.raw`${ANTES}(so que nao|imagina|que nada|que pergunta|mentira|mentirinha|brincadeira|zoeira|zoando|na real|na verdade sou|talvez|quem sabe|nem pensar|de jeito nenhum|kk+|ha(ha)+|rs(rs)*)${DEPOIS}|😂|🤣|😅|😜|😉|😏`,
)
/** Negação antes do termo de automação, na mesma frase: a frase não confirma. */
const NEGACAO = r(String.raw`${ANTES}(nao|nunca|jamais|sem|nada|nem)${DEPOIS}`)
/** Palavra de afirmação antes do termo, na mesma frase. */
const AFIRMACAO = r(
  String.raw`${ANTES}(sim|sou|eh|confirmo|isso|esta falando com|ta falando com)${DEPOIS}`,
)
const TERMO = r(AUTOMACAO)
/** "sou a Marina" depois da confirmação: desmente. "Sou a assistente" não. */
const SE_APRESENTA_COM_NOME = /(?<!\p{L})[Ss]ou (a|o) (?!assistente|Assistente)\p{Lu}\p{Ll}+/u

/**
 * O texto confirma que o atendimento é automatizado, de forma afirmativa (resposta a quem
 * perguntou se é robô). Aprova só se alguma frase (separada por ".", "!", "?", ";" ou quebra de
 * linha) tiver afirmação seguida do termo de automação, sem negação antes do termo e sem
 * terminar em "?". Ironia ou desmentido em qualquer ponto, "sou a <Nome>" e afirmação de
 * humanidade reprovam a mensagem inteira.
 *
 * O jeito certo de confirmar é a frase fixa de `confirmacaoDeAutomacao`: o E5 começa com ela a
 * resposta a quem perguntou, e esta conferência fica como trava do resto.
 */
export function confirmaAutomacao(texto: string): boolean {
  if (afirmaHumanidade(texto) || SE_APRESENTA_COM_NOME.test(texto)) return false
  const normal = normalizar(texto)
  if (IRONIA.test(normal)) return false
  const frasesOriginais = texto.match(/[^.!?;\n]+[.!?;]*/g) ?? []
  return frasesOriginais.some((original) => {
    if (original.trim().endsWith('?')) return false
    const frase = normalizar(original)
    const termo = frase.search(TERMO)
    if (termo < 0) return false
    const antes = frase.slice(0, termo)
    return AFIRMACAO.test(antes) && !NEGACAO.test(antes)
  })
}

/**
 * A frase fixa de confirmação, para o E5 pôr no começo da resposta a quem perguntou se é robô: a
 * confirmação deixa de depender do modelo. Sem o nome da empresa, sem o "da".
 */
export function confirmacaoDeAutomacao(
  identidade: 'pessoa_da_empresa' | 'assistente',
  nomeDaEmpresa: string | null,
): string {
  const empresa = nomeDaEmpresa?.trim()
  if (identidade === 'assistente')
    return empresa
      ? `Sim, sou a assistente virtual da ${empresa}: esta conversa é automatizada.`
      : 'Sim, sou a assistente virtual da empresa: esta conversa é automatizada.'
  return empresa
    ? `Sim, esta conversa é automatizada, da ${empresa}.`
    : 'Sim, esta conversa é automatizada.'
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
