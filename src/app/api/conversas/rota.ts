// Liga as funções de `servico.ts` à sessão e ao HTTP. Toda rota de `/api/conversas` e `/api/funil`
// passa por `rota(...)` ou `rotaDeLeitura(...)`: confere o acesso, monta as dependências a partir
// da sessão (a conta nunca vem do pedido) e transforma erro inesperado numa mensagem pronta para a
// tela.
//
// - `rotaDeLeitura`: ler e responder conversas, assumir, marcar "fechado" ou "perdido" e escrever anotações.
//   Vale com assinatura ativa e nos 3 dias depois do vencimento (`comLeitura`).
// - `rota`: o resto (devolver ao bot, colocar no fluxo e o quadro do funil). Só com assinatura
//   ativa (`comAssinante`).
import 'server-only'
import { provedorDoAmbiente } from '@shared/whatsapp'
import { relatarFalhaDaRota } from '@/lib/erros'
import { acessoDaSessao, comAssinante, comLeitura, type Sessao } from '@/lib/sessao'
import type { Dependencias, Resultado } from './servico'

export interface ContextoComId {
  params: Promise<{ id: string }>
}

async function dependenciasDaSessao(sessao: Sessao): Promise<Dependencias> {
  const { ambiente, contaId } = sessao
  return {
    d1: ambiente.DB,
    contaId,
    usuarioId: sessao.usuarioId,
    provedor: () => provedorDoAmbiente(ambiente),
    fila: ambiente.FILA_AVISOS,
    agora: Date.now(),
    // A guarda da rota já leu a assinatura neste pedido: aqui não há consulta nova. Nos 3 dias
    // depois do vencimento o acesso é `leitura` e o bot não responde.
    assinaturaLiberaOBot: (await acessoDaSessao(sessao)) === 'completo',
  }
}

/** Corpo JSON do pedido, ou `undefined` se não houver ou não for JSON (a validação decide). */
export async function corpoDoPedido(requisicao: Request): Promise<unknown> {
  try {
    return await requisicao.json()
  } catch {
    return undefined
  }
}

type TratadorDeConversas<Contexto> = (
  deps: Dependencias,
  requisicao: Request,
  contexto: Contexto,
) => Promise<Resultado<unknown>>

/** Rota que exige assinatura ativa: devolver ao bot, colocar no fluxo e o quadro do funil. */
export function rota<Contexto = unknown>(tratar: TratadorDeConversas<Contexto>) {
  return comAssinante<Contexto>(comDependencias(tratar))
}

/**
 * Rota de ler e responder, marcar "fechado" ou "perdido" e anotar: vale também nos 3 dias depois
 * do vencimento da assinatura.
 */
export function rotaDeLeitura<Contexto = unknown>(tratar: TratadorDeConversas<Contexto>) {
  return comLeitura<Contexto>(comDependencias(tratar))
}

function comDependencias<Contexto>(tratar: TratadorDeConversas<Contexto>) {
  return async (requisicao: Request, sessao: Sessao, contexto: Contexto): Promise<Response> => {
    try {
      const deps = await dependenciasDaSessao(sessao)
      const { status, corpo } = await tratar(deps, requisicao, contexto)
      return Response.json(corpo, { status, headers: { 'Cache-Control': 'no-store' } })
    } catch (falha) {
      console.error('Erro em rota de conversas', falha)
      // A exceção vai ao Sentry com a causa; sem isso, só o 500 genérico chegava.
      return relatarFalhaDaRota(
        requisicao,
        falha,
        Response.json(
          { erro: 'Algo deu errado do nosso lado. Tente de novo em instantes.' },
          { status: 500 },
        ),
      )
    }
  }
}
