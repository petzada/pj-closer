// Chamada às rotas de API a partir do navegador. Em erro, lança `ErroDoPedido` com a mensagem que
// a rota mandou (já escrita para o usuário) ou uma mensagem padrão de conexão. Recusa de acesso com
// destino (falta assinatura, onboarding ou aceite) leva a pessoa ao destino em vez de virar erro.
import { emAberto, sairParaODestinoDaRecusa } from '@/components/base/recusa'
import type { ErroDaApi } from '@/app/api/busca/tipos'

export class ErroDoPedido extends Error {
  constructor(
    mensagem: string,
    public readonly status: number,
    public readonly codigo?: string,
  ) {
    super(mensagem)
    this.name = 'ErroDoPedido'
  }
}

const SEM_CONEXAO = 'Não conseguimos falar com o PJ Closer. Confira sua internet e tente de novo.'

export async function pedir<Resposta>(
  url: string,
  opcoes: { metodo?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; corpo?: unknown } = {},
): Promise<Resposta> {
  let resposta: Response
  try {
    resposta = await fetch(url, {
      method: opcoes.metodo ?? 'GET',
      headers: opcoes.corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
    })
  } catch {
    throw new ErroDoPedido(SEM_CONEXAO, 0)
  }
  const corpo = (await resposta.json().catch(() => null)) as (Resposta & Partial<ErroDaApi>) | null
  if (!resposta.ok && sairParaODestinoDaRecusa(resposta.status, corpo)) return emAberto<Resposta>()
  if (!resposta.ok || corpo === null) {
    throw new ErroDoPedido(
      corpo?.erro ?? 'Algo deu errado do nosso lado. Tente de novo em instantes.',
      resposta.status,
      corpo?.codigo,
    )
  }
  return corpo
}

export function mensagemDoErro(falha: unknown): string {
  return falha instanceof ErroDoPedido ? falha.message : SEM_CONEXAO
}
