// POST /api/csp: relatórios de violação da política de conteúdo (`report-uri` e `report-to` do
// `next.config.ts`). Só registra no log do Worker, para o fundador conferir o que a política
// bloqueou: diretiva, origem bloqueada e página (só o caminho). Nada da pessoa: sem IP, sem consulta
// da URL, sem trecho de código. Responde sempre 204, sem login (quem manda é o navegador).
//
// Formatos: `application/csp-report` (`report-uri`, um relatório em `csp-report`) e
// `application/reports+json` (`report-to`, uma lista de `{ type: 'csp-violation', body }`).
import { limitador } from '@/lib/limite'

/**
 * O `report-to` junta num pedido só os relatórios do último minuto, e cada um traz a política
 * inteira (`originalPolicy`, mais de 1 KB): com 16 KB, um lote de uns 10 relatórios (justo quando a
 * política quebra uma tela) seria descartado inteiro.
 */
export const TAMANHO_MAXIMO_DO_RELATORIO = 64 * 1024
/** Relatórios registrados a cada 10 minutos, por isolado: uma página com defeito não enche o log. */
export const TETO_DE_RELATORIOS = 50
const teto = limitador(TETO_DE_RELATORIOS, 10 * 60_000)

export interface Violacao {
  diretiva: string
  bloqueado: string
  pagina: string
  modo: string
}

const texto = (valor: unknown) => (typeof valor === 'string' ? valor : '')

/** Só a origem do que foi bloqueado (`inline`, `eval`, `data` e afins ficam como vieram). */
function origemBloqueada(valor: string): string {
  if (!valor) return 'desconhecido'
  try {
    const url = new URL(valor)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin
    return url.protocol.replace(/:$/, '')
  } catch {
    return valor.slice(0, 40)
  }
}

/**
 * Só o caminho da página, com os trechos variáveis trocados por `:x` (código de convite, id de
 * vendedor ou de campanha): o log mostra a tela, não quem estava nela.
 */
function caminho(valor: string): string {
  try {
    return new URL(valor).pathname
      .slice(0, 200)
      .split('/')
      .map((trecho) => (/\d/.test(trecho) || trecho.length > 30 ? ':x' : trecho))
      .join('/')
  } catch {
    return ''
  }
}

/** O corpo como texto, parando no teto (sem `content-length`, `text()` leria tudo). */
async function lerComTeto(requisicao: Request): Promise<string | null> {
  if (!requisicao.body) return ''
  const leitor = requisicao.body.getReader()
  const partes: Uint8Array[] = []
  let tamanho = 0
  for (;;) {
    const { done, value } = await leitor.read()
    if (done) break
    tamanho += value.byteLength
    if (tamanho > TAMANHO_MAXIMO_DO_RELATORIO) {
      await leitor.cancel().catch(() => {})
      return null
    }
    partes.push(value)
  }
  const tudo = new Uint8Array(tamanho)
  let posicao = 0
  for (const parte of partes) {
    tudo.set(parte, posicao)
    posicao += parte.byteLength
  }
  return new TextDecoder().decode(tudo)
}

function violacao(corpo: Record<string, unknown>): Violacao | null {
  // `report-uri` usa hífens; `report-to` usa camelCase.
  const diretiva =
    texto(corpo.effectiveDirective) ||
    texto(corpo['effective-directive']) ||
    texto(corpo['violated-directive'])
  if (!diretiva) return null
  return {
    diretiva: diretiva.split(' ')[0]!.slice(0, 40),
    bloqueado: origemBloqueada(texto(corpo.blockedURL) || texto(corpo['blocked-uri'])),
    pagina: caminho(texto(corpo.documentURL) || texto(corpo['document-uri'])),
    modo: texto(corpo.disposition) === 'report' ? 'report' : 'enforce',
  }
}

export function lerViolacoes(bruto: string): Violacao[] {
  const dados = JSON.parse(bruto) as unknown
  const corpos: Record<string, unknown>[] = []
  if (Array.isArray(dados)) {
    for (const item of dados.slice(0, 50)) {
      if (
        item &&
        typeof item === 'object' &&
        (item as { type?: unknown }).type === 'csp-violation'
      ) {
        const corpo = (item as { body?: unknown }).body
        if (corpo && typeof corpo === 'object') corpos.push(corpo as Record<string, unknown>)
      }
    }
  } else if (dados && typeof dados === 'object') {
    const corpo = (dados as { 'csp-report'?: unknown })['csp-report']
    if (corpo && typeof corpo === 'object') corpos.push(corpo as Record<string, unknown>)
  }
  return corpos.map(violacao).filter((v): v is Violacao => v !== null)
}

export async function receberRelatorioDeCsp(
  requisicao: Request,
  deps: { agora: number; registrar: (violacao: Violacao) => void },
): Promise<Response> {
  const nada = new Response(null, { status: 204 })
  try {
    const declarado = Number(requisicao.headers.get('content-length') ?? '0')
    if (declarado > TAMANHO_MAXIMO_DO_RELATORIO) return nada
    const bruto = await lerComTeto(requisicao)
    if (bruto === null) return nada
    for (const v of lerViolacoes(bruto)) {
      if (!teto.permitir('csp', deps.agora)) break
      deps.registrar(v)
    }
  } catch {
    // Corpo estranho: ignorado.
  }
  return nada
}
