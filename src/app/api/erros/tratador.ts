// POST /api/erros { tipo, mensagem, pilha?, pagina?, etiquetas? }: erro que aconteceu no navegador
// (em qualquer página, com ou sem login), repassado ao Sentry pelo servidor. Assim o DSN fica no
// servidor e o envio não depende de bloqueador de anúncio. Responde sempre 204.
//
// A conta (da sessão) ou, sem login, o IP do pedido servem só para o teto de envios, na memória do
// isolado: nenhum dos dois vai ao Sentry. Sem login vale também um teto geral, para que alguém
// trocando de IP não gaste a cota do Sentry.
import type { ErroParaOSentry } from '@shared/sentry/envelope'
import { limitador } from '@/lib/limite'

export const TAMANHO_MAXIMO_DO_ERRO = 16 * 1024
/** Erros por conta (ou por IP, sem login) a cada 10 minutos, por isolado. */
const limite = limitador(20, 10 * 60_000)
/**
 * Erros de quem não tem login, somados, a cada 10 minutos, por isolado. Baixo de propósito: a rota
 * é aberta e a cota do Sentry é a mesma do motor. Erro de verdade nas páginas abertas se repete e
 * já sai nos primeiros envios.
 */
export const TETO_SEM_LOGIN = 30
const limiteSemLogin = limitador(TETO_SEM_LOGIN, 10 * 60_000)

const texto = (valor: unknown, corte: number) =>
  typeof valor === 'string' ? valor.slice(0, corte) : ''

export interface DependenciasDoErro {
  /** Conta da sessão; `null` sem login. */
  contaId: string | null
  /** IP do pedido (`cf-connecting-ip`), usado só sem login e só para o teto. */
  ip?: string | null
  agora: number
  relatar: (erro: ErroParaOSentry) => Promise<void>
}

function cabeNoTeto(deps: DependenciasDoErro): boolean {
  if (deps.contaId) return limite.permitir(`conta:${deps.contaId}`, deps.agora)
  return (
    limite.permitir(`ip:${deps.ip ?? 'desconhecido'}`, deps.agora) &&
    limiteSemLogin.permitir('sem-login', deps.agora)
  )
}

export async function receberErroDoNavegador(
  requisicao: Request,
  deps: DependenciasDoErro,
): Promise<Response> {
  const nada = new Response(null, { status: 204 })
  try {
    const declarado = Number(requisicao.headers.get('content-length') ?? '0')
    if (declarado > TAMANHO_MAXIMO_DO_ERRO) return nada
    const bruto = await requisicao.text()
    if (bruto.length > TAMANHO_MAXIMO_DO_ERRO) return nada
    const corpo = JSON.parse(bruto) as Record<string, unknown>
    const mensagem = texto(corpo.mensagem, 1_000)
    if (!mensagem) return nada
    if (!cabeNoTeto(deps)) return nada
    const etiquetas: Record<string, string> = {}
    if (corpo.etiquetas && typeof corpo.etiquetas === 'object') {
      for (const [chave, valor] of Object.entries(corpo.etiquetas).slice(0, 8)) {
        if (typeof valor === 'string') etiquetas[chave] = valor
      }
    }
    etiquetas.login = deps.contaId ? 'sim' : 'nao'
    await deps.relatar({
      tipo: texto(corpo.tipo, 80) || 'Error',
      mensagem,
      pilha: texto(corpo.pilha, 8_000) || null,
      origem: 'navegador',
      rota: texto(corpo.pagina, 200) || null,
      etiquetas,
    })
  } catch {
    // Corpo estranho: ignorado.
  }
  return nada
}
