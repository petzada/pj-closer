// Liga as funções de `servico.ts` à sessão e ao HTTP. Toda rota de `/api/suporte` passa por aqui:
// exige conta pronta (a área logada; a assinatura não importa, quem está com ela vencida também
// precisa de suporte), monta as dependências a partir da sessão (a conta nunca vem do pedido) e
// transforma erro inesperado numa mensagem pronta para a tela.
import 'server-only'
import { comContaPronta, type Sessao } from '@/lib/sessao'
import type { Dependencias, Resultado } from './servico'

/** Corpo JSON do pedido, ou `undefined` se não houver ou não for JSON (a validação decide). */
async function corpoDoPedido(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    return undefined
  }
}

type TratadorDoSuporte = (deps: Dependencias, corpo: unknown) => Promise<Resultado<unknown>>

export function rotaDoSuporte(tratar: TratadorDoSuporte) {
  return comContaPronta(async (requisicao: Request, sessao: Sessao): Promise<Response> => {
    try {
      const { ambiente, contaId } = sessao
      const corpo = requisicao.method === 'GET' ? undefined : await corpoDoPedido(requisicao)
      const { status, corpo: resposta } = await tratar(
        { d1: ambiente.DB, contaId, fila: ambiente.FILA_AVISOS, agora: Date.now() },
        corpo,
      )
      return Response.json(resposta, { status, headers: { 'Cache-Control': 'no-store' } })
    } catch (falha) {
      console.error('Erro em rota do suporte', falha)
      return Response.json(
        { erro: 'Algo deu errado do nosso lado. Tente de novo em instantes.' },
        { status: 500 },
      )
    }
  })
}
