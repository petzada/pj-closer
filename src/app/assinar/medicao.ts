// Medição da tela `/assinar`: por onde a pessoa passou (`POST /api/assinatura/passo`). E os erros
// do navegador de qualquer página (`POST /api/erros`, repassados ao Sentry pelo servidor). Tudo em
// segundo plano: falha aqui nunca aparece para quem está pagando. Nada de dado da pessoa: só o passo e um motivo curto.
import type { PassoDoPagamento } from '@shared/contratos/assinatura'

export interface Medidor {
  /** Marca um passo. `detalhe`: motivo curto (campos inválidos, código do erro, etapa). */
  passo(passo: PassoDoPagamento, detalhe?: string): void
  /** Relata um erro inesperado do navegador. `etiquetas`: onde aconteceu (etapa, meio). */
  erro(erro: unknown, etiquetas?: Record<string, string>): void
}

/** Medidor que não mede nada (testes e prévia). */
export const MEDIDOR_DESLIGADO: Medidor = { passo() {}, erro() {} }

/** Erros iguais na mesma página saem uma vez só; no máximo isto por página. */
const MAXIMO_DE_ERROS_POR_PAGINA = 10

function enviar(caminho: string, corpo: unknown, aoSair = false) {
  try {
    const json = JSON.stringify(corpo)
    // Saindo da página, só o `sendBeacon` garante a entrega.
    if (aoSair && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon(caminho, new Blob([json], { type: 'application/json' }))
      return
    }
    void fetch(caminho, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: json,
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Medição nunca atrapalha.
  }
}

/**
 * Falha de rede num `fetch` do navegador: a internet da pessoa caiu no meio de um pedido. Não é
 * defeito nosso e chega sem pilha útil; queda do servidor aparece pelo Sentry do próprio servidor.
 * As três primeiras são do pedido (Chrome, Safari e Firefox, nessa ordem); as duas últimas, da
 * resposta cortada no meio da leitura.
 */
const FALHAS_DE_REDE = new Set([
  'Failed to fetch',
  'Load failed',
  'NetworkError when attempting to fetch resource.',
  'network error',
  'Error in input stream',
])

/** Ignora o que não é nosso: extensões e navegadores embutidos, queda da internet e ruído conhecido. */
function ehRuido(tipo: string, mensagem: string, pilha: string): boolean {
  return (
    (tipo === 'TypeError' && FALHAS_DE_REDE.has(mensagem)) ||
    // Erro de script de outro domínio (Pixel, AbacatePay): o navegador esconde tudo, sem pilha.
    mensagem === 'Script error.' ||
    /ResizeObserver loop/.test(mensagem) ||
    /(?:chrome|moz|safari(?:-web)?)-extension:\/\//.test(pilha) ||
    // Script que o navegador embutido do Instagram e do Facebook injeta; o Safari
    // mascara o endereço das extensões.
    /(?:iabjs|webkit-masked-url):\/\//.test(pilha)
  )
}

function temDigest(erro: unknown): boolean {
  return (
    typeof erro === 'object' &&
    erro !== null &&
    'digest' in erro &&
    typeof (erro as { digest: unknown }).digest === 'string'
  )
}

export function medidorDasRotas(): Medidor {
  const vistos = new Set<string>()
  return {
    passo(passo, detalhe) {
      enviar('/api/assinatura/passo', { passo, ...(detalhe ? { detalhe } : {}) }, passo === 'saiu')
    },
    erro(erro, etiquetas = {}) {
      // Erro com `digest` veio do servidor (tela, ação de servidor): o próprio servidor já o
      // relatou (`onRequestError`), com a mensagem que o navegador não recebe.
      if (temDigest(erro)) return
      // Pedido cancelado (a pessoa trocou de página no meio de um `fetch`): não é falha. O
      // `DOMException` nem sempre é `instanceof Error`, por isso o nome.
      if ((erro as { name?: unknown } | null)?.name === 'AbortError') return
      const tipo = erro instanceof Error ? erro.name : 'Error'
      const mensagem =
        erro instanceof Error ? erro.message : typeof erro === 'string' ? erro : 'erro sem mensagem'
      const pilha = erro instanceof Error ? (erro.stack ?? '') : ''
      if (ehRuido(tipo, mensagem, pilha)) return
      const chave = `${tipo}:${mensagem}`
      if (vistos.has(chave) || vistos.size >= MAXIMO_DE_ERROS_POR_PAGINA) return
      vistos.add(chave)
      enviar('/api/erros', {
        tipo,
        mensagem,
        pilha,
        pagina: typeof window !== 'undefined' ? window.location.pathname : '',
        etiquetas,
      })
    },
  }
}
