// Leitura do site (ou do Instagram) no onboarding (RF4, quadro 02). Busca só a página que a pessoa
// colou, com tempo-limite e teto de tamanho, e devolve o texto visível para a IA montar o perfil.
// Fora do ar, bloqueado ou sem texto que sirva: `ok: false`, e a tela segue com as perguntas curtas.
// Nunca lança.

/** Quanto esperar o site responder (a leitura inteira tem 60 segundos, seção 8). */
export const TEMPO_LIMITE_DO_SITE_MS = 15_000
/** Até quanto do HTML é lido. Página maior é cortada (o começo traz o que interessa). */
const TETO_DO_HTML_BYTES = 1_000_000
/** Até quanto do texto vai para a IA. */
export const TETO_DO_TEXTO_DO_SITE = 12_000
/** Abaixo disto, o site não diz o bastante para montar o perfil. */
export const MINIMO_DO_TEXTO_DO_SITE = 120
const TETO_DO_ENDERECO = 300

export interface SiteNormalizado {
  /** Endereço completo, com `https://` quando a pessoa não escreveu o protocolo. */
  url: string
  instagram: boolean
}

export type LeituraDoSite =
  { ok: true; texto: string } | { ok: false; motivo: 'fora_do_ar' | 'sem_texto' }

/** Nome de host que não é site público (rede interna, endereço numérico, sem domínio). */
function hostProibido(host: string): boolean {
  const nome = host.toLowerCase().replace(/\.$/, '')
  if (!nome.includes('.')) return true
  if (/^\[.*\]$/.test(nome) || /^\d{1,3}(\.\d{1,3}){3}$/.test(nome)) return true
  return /(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/.test(nome)
}

/**
 * O endereço digitado como site ou Instagram, ou `null` se não serve. Aceita `exemplo.com.br`,
 * `https://exemplo.com.br/sobre`, `@perfil` e `instagram.com/perfil`. Só http e https, sem
 * usuário e senha, sem endereço numérico nem rede interna.
 */
export function normalizarSite(digitado: string): SiteNormalizado | null {
  const texto = digitado.trim()
  if (!texto || texto.length > TETO_DO_ENDERECO || /\s/.test(texto)) return null
  const arroba = /^@([\w.]{1,30})$/.exec(texto)
  if (arroba) return { url: `https://www.instagram.com/${arroba[1]}/`, instagram: true }

  let endereco: URL
  try {
    endereco = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : `https://${texto}`)
  } catch {
    return null
  }
  if (endereco.protocol !== 'https:' && endereco.protocol !== 'http:') return null
  if (endereco.username || endereco.password) return null
  if (endereco.port && endereco.port !== '80' && endereco.port !== '443') return null
  if (hostProibido(endereco.hostname)) return null
  endereco.hash = ''
  const instagram = /(^|\.)instagram\.com$/i.test(endereco.hostname)
  return { url: endereco.toString(), instagram }
}

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodificar(texto: string): string {
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (inteiro, codigo: string) => {
    if (codigo[0] === '#') {
      const numero =
        codigo[1] === 'x' || codigo[1] === 'X'
          ? parseInt(codigo.slice(2), 16)
          : parseInt(codigo.slice(1), 10)
      return Number.isFinite(numero) && numero > 0 && numero < 0x110000
        ? String.fromCodePoint(numero)
        : ' '
    }
    return ENTIDADES[codigo.toLowerCase()] ?? inteiro
  })
}

function conteudoDaMeta(html: string, nome: string): string | null {
  const padroes = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${nome}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${nome}["']`, 'i'),
  ]
  for (const padrao of padroes) {
    const achado = padrao.exec(html)
    if (achado?.[1]?.trim()) return decodificar(achado[1]).trim()
  }
  return null
}

/**
 * O texto que interessa de uma página: título, descrições (inclusive as do Instagram, que vêm só
 * nas metas) e o texto visível, sem scripts, estilos e marcação, cortado em `TETO_DO_TEXTO_DO_SITE`.
 */
export function textoDoHtml(html: string): string {
  const titulo = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  const metas = ['description', 'og:title', 'og:description']
    .map((nome) => conteudoDaMeta(html, nome))
    .filter((valor): valor is string => Boolean(valor))
  const corpo = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|section|article|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  const partes = [titulo ? decodificar(titulo) : '', ...metas, decodificar(corpo)]
  const vistas = new Set<string>()
  const linhas: string[] = []
  for (const parte of partes) {
    for (const linha of parte.split('\n')) {
      const limpa = linha.replace(/\s+/g, ' ').trim()
      if (limpa.length < 2 || vistas.has(limpa)) continue
      vistas.add(limpa)
      linhas.push(limpa)
    }
  }
  return linhas.join('\n').slice(0, TETO_DO_TEXTO_DO_SITE)
}

async function lerComTeto(resposta: Response): Promise<string> {
  if (!resposta.body) return ''
  const leitor = resposta.body.getReader()
  const partes: Uint8Array[] = []
  let lidos = 0
  while (lidos < TETO_DO_HTML_BYTES) {
    const { done, value } = await leitor.read()
    if (done || !value) break
    partes.push(value)
    lidos += value.byteLength
  }
  await leitor.cancel().catch(() => {})
  const tudo = new Uint8Array(Math.min(lidos, TETO_DO_HTML_BYTES))
  let posicao = 0
  for (const parte of partes) {
    const cabe = Math.min(parte.byteLength, tudo.byteLength - posicao)
    tudo.set(parte.subarray(0, cabe), posicao)
    posicao += cabe
    if (posicao >= tudo.byteLength) break
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(tudo)
}

export interface DependenciasDaLeitura {
  /** Injetável nos testes (nunca a internet de verdade). Padrão: o `fetch` global. */
  fetch?: typeof fetch
  tempoLimiteMs?: number
}

/** Lê a página do site normalizado. Nunca lança: falha vira `fora_do_ar` ou `sem_texto`. */
export async function lerSite(
  site: SiteNormalizado,
  dependencias: DependenciasDaLeitura = {},
): Promise<LeituraDoSite> {
  const buscar = dependencias.fetch ?? fetch
  const tempo = dependencias.tempoLimiteMs ?? TEMPO_LIMITE_DO_SITE_MS
  const controle = new AbortController()
  const relogio = setTimeout(() => controle.abort(), tempo)
  try {
    const resposta = await buscar(site.url, {
      redirect: 'follow',
      signal: controle.signal,
      headers: {
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'accept-language': 'pt-BR,pt;q=0.9',
        'user-agent': 'Mozilla/5.0 (compatible; PJCloser/1.0; +https://pjcloser.com)',
      },
    })
    if (!resposta.ok) {
      await resposta.body?.cancel().catch(() => {})
      return { ok: false, motivo: 'fora_do_ar' }
    }
    const tipo = resposta.headers.get('content-type') ?? ''
    if (tipo && !/html|text\/plain/i.test(tipo)) {
      await resposta.body?.cancel().catch(() => {})
      return { ok: false, motivo: 'sem_texto' }
    }
    const html = await Promise.race([
      lerComTeto(resposta),
      new Promise<never>((_, rejeitar) =>
        controle.signal.addEventListener('abort', () => rejeitar(new Error('tempo'))),
      ),
    ])
    const texto = textoDoHtml(html)
    if (texto.length < MINIMO_DO_TEXTO_DO_SITE) return { ok: false, motivo: 'sem_texto' }
    return { ok: true, texto }
  } catch (erro) {
    // O endereço é do cliente: não vai para o log.
    console.warn('onboarding: leitura do site falhou', {
      evento: 'onboarding_site_falhou',
      erro: (erro instanceof Error ? erro.name : 'erro').slice(0, 60),
    })
    return { ok: false, motivo: 'fora_do_ar' }
  } finally {
    clearTimeout(relogio)
  }
}
