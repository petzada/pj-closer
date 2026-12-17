// Pedido do navegador às rotas de API do onboarding e do número. Devolve o corpo já lido, ou
// lança `ErroDoPedido` com a mensagem que a rota mandou (sempre pronta para mostrar na tela).
//
// Recusa de acesso com destino (402 ou 403 com `destino`): em vez de mostrar o erro, a tela leva a
// pessoa ao destino (`src/components/base/recusa.ts`).
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'

export { destinoDaRecusa } from '@/components/base/recusa'

export class ErroDoPedido extends Error {
  constructor(
    mensagem: string,
    public readonly status: number,
    /** Mensagem por campo do formulário, quando a rota aponta o campo. */
    public readonly campos: Record<string, string> = {},
    public readonly corpo: Record<string, unknown> = {},
  ) {
    super(mensagem)
    this.name = 'ErroDoPedido'
  }
}

const SEM_INTERNET = 'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.'
const ERRO_NOSSO = 'Algo deu errado do nosso lado. Tente de novo em instantes.'

export async function pedir<Resposta>(
  caminho: string,
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' = 'GET',
  corpo?: unknown,
): Promise<Resposta> {
  let resposta: Response
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      headers: corpo === undefined ? undefined : { 'content-type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: 'no-store',
    })
  } catch {
    throw new ErroDoPedido(SEM_INTERNET, 0)
  }

  let lido: Record<string, unknown> = {}
  try {
    lido = (await resposta.json()) as Record<string, unknown>
  } catch {
    // Resposta sem JSON (erro de infraestrutura): vale a mensagem genérica abaixo.
  }
  if (resposta.ok) return lido as Resposta

  // Sessão encerrada: recarrega de propósito na tela de login, descartando o que está em memória.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (resposta.status === 401) window.location.assign('/entrar')

  // Falta assinatura, onboarding ou aceite: a página está saindo para o destino. A promessa fica
  // em aberto de propósito, para a tela não piscar uma mensagem de erro no caminho.
  if (sairParaODestinoDaRecusa(resposta.status, lido)) return emAberto<Resposta>()
  throw new ErroDoPedido(
    typeof lido.erro === 'string' ? lido.erro : ERRO_NOSSO,
    resposta.status,
    (lido.campos as Record<string, string> | undefined) ?? {},
    lido,
  )
}

/** Mensagem para mostrar ao usuário a partir de qualquer erro. */
export function mensagemDoErro(falha: unknown): string {
  return falha instanceof ErroDoPedido ? falha.message : ERRO_NOSSO
}
