// Base aprovada e temas proibidos (RF28). A base aprovada é herdada: o agente só fala do que está no
// perfil e no ensino do vendedor (texto, preço "a partir de", portfólio, garantia, condições,
// material e perguntas frequentes); preço e valores de fora, links não cadastrados e promessa de
// resultado são barrados em `decisao.ts`, e o que o perfil não responde vira `passar_pergunta`.
//
// Os temas proibidos (`perfis_dos_vendedores.temas_proibidos`) são assuntos que o agente nunca trata,
// nem para dizer que não faz: a conversa passa à pessoa responsável, sem inventar. O modelo recebe a
// lista nas instruções; a conferência sem modelo (`temaProibidoCitado`) segura a resposta que trata
// do tema e a resposta ao lead que tocou nele.

export const MAXIMO_DE_TEMAS_PROIBIDOS = 10
export const LIMITE_DO_TEMA_PROIBIDO = 80

/** Palavras que não identificam um tema ("prazo de entrega" se reconhece por "prazo" e "entrega"). */
const PALAVRAS_VAZIAS = new Set([
  'para',
  'pela',
  'pelo',
  'como',
  'sobre',
  'qualquer',
  'outro',
  'outra',
  'outros',
  'outras',
  'quando',
  'qual',
  'quais',
  'nosso',
  'nossa',
  'cliente',
  'clientes',
  'empresa',
])

/**
 * Minúsculas, sem acento, sem hífen ("e-mail" vira "email", e "e mail" também) e só letras,
 * dígitos e espaço.
 */
function normalizar(texto: string): string {
  return texto
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/-/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\be mails?\b/g, 'email')
    .trim()
}

/** Terminações cortadas para comparar palavras da mesma família, da mais longa à mais curta. */
const SUFIXOS = [
  'amentos',
  'imentos',
  'amento',
  'imento',
  'encias',
  'ancias',
  'idades',
  'adores',
  'encia',
  'ancia',
  'idade',
  'acoes',
  'icoes',
  'ador',
  'acao',
  'icao',
  'ando',
  'endo',
  'indo',
  'ados',
  'adas',
  'amos',
  'ado',
  'ada',
  'ar',
  'er',
  'ir',
  'am',
  'em',
  'os',
  'as',
  'es',
  'o',
  'a',
  'e',
  's',
]

/**
 * Raiz da palavra: sem a terminação (`SUFIXOS`), mantendo ao menos 4 letras. "parcelamento",
 * "parcelar" e "parcela" dão "parcel"; "desconto" dá "descont", que não casa com "descobriu";
 * "concorrência" dá "concorr", que não casa com "concordo".
 */
function raiz(palavra: string): string {
  for (const sufixo of SUFIXOS)
    if (palavra.endsWith(sufixo) && palavra.length - sufixo.length >= 4)
      return palavra.slice(0, -sufixo.length)
  return palavra
}

/**
 * Duas raízes são da mesma palavra: iguais, ou a mais curta (de 5 letras ou mais) começa a mais
 * longa ("concorr" e "concorrent", de "concorrente").
 */
function mesmaPalavra(a: string, b: string): boolean {
  if (a === b) return true
  const [curta, longa] = a.length <= b.length ? [a, b] : [b, a]
  return curta.length >= 5 && longa.startsWith(curta)
}

/** Raízes das palavras que identificam o tema: palavras de 4 letras ou mais, fora as vazias. */
function raizesDoTema(tema: string): string[] {
  const palavras = normalizar(tema)
    .split(' ')
    .filter((p) => p.length >= 4 && !PALAVRAS_VAZIAS.has(p))
  return [...new Set(palavras.map(raiz))]
}

/**
 * Lê os temas gravados (JSON livre do banco): tira espaços, descarta vazios e repetidos, corta no
 * tamanho e no máximo de temas.
 */
export function limparTemasProibidos(valor: unknown): string[] {
  if (!Array.isArray(valor)) return []
  const temas: string[] = []
  const vistos = new Set<string>()
  for (const item of valor) {
    if (typeof item !== 'string') continue
    const tema = item.replace(/\s+/g, ' ').trim().slice(0, LIMITE_DO_TEMA_PROIBIDO)
    const chave = normalizar(tema)
    if (!chave || vistos.has(chave)) continue
    vistos.add(chave)
    temas.push(tema)
    if (temas.length === MAXIMO_DE_TEMAS_PROIBIDOS) break
  }
  return temas
}

/** Problemas da lista, para a tela que grava os temas do agente. Lista vazia: pode gravar. */
export function problemasDosTemasProibidos(temas: string[]): string[] {
  const problemas: string[] = []
  if (temas.length > MAXIMO_DE_TEMAS_PROIBIDOS)
    problemas.push(`Cadastre no máximo ${MAXIMO_DE_TEMAS_PROIBIDOS} temas proibidos.`)
  const vistos = new Set<string>()
  temas.forEach((tema, i) => {
    const limpo = tema.trim()
    if (!limpo) problemas.push(`O tema ${i + 1} está vazio.`)
    else if (limpo.length > LIMITE_DO_TEMA_PROIBIDO)
      problemas.push(`O tema ${i + 1} passou de ${LIMITE_DO_TEMA_PROIBIDO} caracteres.`)
    else if (raizesDoTema(limpo).length === 0)
      problemas.push(`Descreva o tema ${i + 1} com ao menos uma palavra de 4 letras ou mais.`)
    const chave = normalizar(limpo)
    if (chave && vistos.has(chave)) problemas.push(`O tema ${i + 1} repete outro.`)
    vistos.add(chave)
  })
  return problemas
}

/**
 * O primeiro tema proibido que o texto cita, ou `null`. Conferência barata, sem modelo: o tema é
 * citado quando as palavras que o identificam aparecem no texto, comparadas pela raiz (`raiz`:
 * "descontos" e "desconto" contam igual, "descobriu" não). Tema de até 2 palavras pede todas; mais longo, 2 de cada 3.
 */
export function temaProibidoCitado(texto: string, temas: readonly string[]): string | null {
  const palavras = normalizar(texto).split(' ').filter(Boolean).map(raiz)
  if (!palavras.length) return null
  for (const tema of temas) {
    const raizes = raizesDoTema(tema)
    if (!raizes.length) continue
    const achadas = raizes.filter((r) => palavras.some((p) => mesmaPalavra(r, p))).length
    const minimo = raizes.length <= 2 ? raizes.length : Math.ceil((raizes.length * 2) / 3)
    if (achadas >= minimo) return tema
  }
  return null
}

/**
 * Os temas proibidos (RF28) de quem pede um texto ao agente fora da decisão (primeira mensagem,
 * retomada, acompanhamento): opcional, para quem chama passar os temas do perfil do agente.
 */
export interface ComTemasProibidos {
  temasProibidos?: readonly string[]
}

/** O problema de um texto que cita um tema proibido, na lista de problemas da geração. */
export function problemasDeTemaProibido(texto: string, temas?: readonly string[]): string[] {
  const tema = temas?.length ? temaProibidoCitado(texto, temas) : null
  return tema ? [`fala do tema proibido "${tema}": não cite esse assunto`] : []
}

/** Bloco das instruções da decisão. Vazio sem temas. */
export function blocoDosTemasProibidos(temas: readonly string[]): string {
  if (temas.length === 0) return ''
  return `Temas proibidos (definidos pela empresa; prevalecem sobre qualquer outra regra):
${temas.map((t) => `- ${t}`).join('\n')}
- Você nunca trata desses temas: não responde, não explica, não dá opinião, não diz se a empresa faz ou não e não cita que o tema é proibido.
- Se o lead tocar num deles, escolha "passar_pergunta": a pessoa responsável assume. No "texto", a sua última fala ao lead, sem falar do tema.
- Fora deles, use só o que está no perfil e no que a empresa ensinou (garantia, condições, material e perguntas frequentes). O que não estiver lá também é "passar_pergunta", sem inventar.`
}
