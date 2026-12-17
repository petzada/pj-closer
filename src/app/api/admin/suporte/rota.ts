// Liga as funções de `servico.ts` ao HTTP. A guarda (`comFundador`) fica no `route.ts` de cada
// rota, como em todo o `/api/admin`; aqui só as dependências (a partir do ambiente da sessão), a
// leitura do corpo e a resposta, com erro inesperado virando mensagem pronta para a tela.
import 'server-only'
import type { Sessao } from '@/lib/sessao'
import type { Dependencias, Resultado } from './servico'

export type Rota = { params: Promise<{ id: string }> }

export function dependencias(sessao: Sessao): Dependencias {
  return { d1: sessao.ambiente.DB, fila: sessao.ambiente.FILA_AVISOS, agora: Date.now() }
}

/** Corpo JSON do pedido, ou `undefined` se não houver ou não for JSON (a validação decide). */
export async function corpoDoPedido(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    return undefined
  }
}

export async function responder(tratar: () => Promise<Resultado<unknown>>): Promise<Response> {
  try {
    const { status, corpo } = await tratar()
    return Response.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
  } catch (falha) {
    console.error('Erro em rota do painel de suporte', falha)
    return Response.json(
      { erro: 'Algo deu errado do nosso lado. Tente de novo em instantes.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
