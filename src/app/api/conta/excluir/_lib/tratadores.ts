// Tratadores de `/api/conta/excluir` (tema 11 das melhorias do feedback): o que a tela da Conta lê
// antes do botão "Excluir minha conta" e o pedido em si. O `route.ts` só confere a sessão
// (`comConta`) e liga a biblioteca de login; os testes chamam direto, com o D1 em memória.
//
// GET  → 200 `SituacaoDaExclusaoNaTela`.
// POST `{ confirmacao: "EXCLUIR" }` → 200 `{ ok: true, exclusaoPedidaEm, destino: "/" }`, com as
//      sessões encerradas; 422 confirmação errada; 409 com `pendencias` (assinatura, adicional ou
//      complemento em cobrança); 403 na conta do fundador. O `contaId` sai sempre da sessão.
import type { D1Database } from '@cloudflare/workers-types'
import { z } from 'zod'
import type { IdConta } from '@shared/contratos/conta'
import { CONFIRMACAO_DA_EXCLUSAO } from '@shared/contratos/exclusao'
import type { Instante } from '@shared/contratos/tempo'
import { repositorioDeExclusao, type PendenciaDaExclusao } from '@shared/db/repos/exclusao/exclusao'
import { erro, lerCorpo } from '../../../onboarding/_lib/http'

export interface DependenciasDaExclusao {
  d1: D1Database
  contaId: IdConta
  agora: Instante
  /** Encerra todas as sessões do usuário logado (biblioteca de login). */
  encerrarSessoes: () => Promise<void>
}

/** Uma pendência com o texto e o caminho da tela que resolve. */
export interface PendenciaNaTela {
  motivo: PendenciaDaExclusao
  mensagem: string
  destino: string
}

/** O que a seção "Excluir minha conta" da Conta recebe no GET. */
export interface SituacaoDaExclusaoNaTela {
  /** O botão libera. */
  podeExcluir: boolean
  /** A conta do fundador nunca é excluída por aqui (a tela não mostra a seção). */
  fundador: boolean
  /** O que falta antes de liberar, na ordem em que a tela mostra. Vazio quando pode excluir. */
  pendencias: PendenciaNaTela[]
  /** Quando o pedido já foi feito; a conta sai em até 1 hora. `null` sem pedido. */
  exclusaoPedidaEm: Instante | null
  /** A palavra que a pessoa digita para confirmar. */
  confirmacao: typeof CONFIRMACAO_DA_EXCLUSAO
}

export interface PedidoDeExclusaoAceito {
  ok: true
  exclusaoPedidaEm: Instante
  /** Para onde a tela leva depois do pedido (as sessões já foram encerradas). */
  destino: '/'
}

const PENDENCIAS: Record<PendenciaDaExclusao, Omit<PendenciaNaTela, 'motivo'>> = {
  assinatura: {
    mensagem:
      'Cancele a assinatura antes de excluir a conta. Depois do cancelamento, a exclusão é na hora, e o período já pago se perde.',
    destino: '/conta',
  },
  vendedor_adicional: {
    mensagem: 'Remova os vendedores adicionais pagos antes de excluir a conta.',
    destino: '/vendedores',
  },
}

function naTela(pendencias: PendenciaDaExclusao[]): PendenciaNaTela[] {
  return pendencias.map((motivo) => ({ motivo, ...PENDENCIAS[motivo] }))
}

const SEM_CACHE = { 'Cache-Control': 'no-store' }

export async function lerSituacaoDaExclusao(
  deps: Pick<DependenciasDaExclusao, 'd1' | 'contaId'>,
): Promise<Response> {
  const situacao = await repositorioDeExclusao(deps.d1, deps.contaId).situacao()
  if (!situacao) return erro(404, 'Conta não encontrada.')
  const corpo: SituacaoDaExclusaoNaTela = {
    podeExcluir: situacao.podeExcluir,
    fundador: situacao.fundador,
    pendencias: naTela(situacao.pendencias),
    exclusaoPedidaEm: situacao.exclusaoPedidaEm,
    confirmacao: CONFIRMACAO_DA_EXCLUSAO,
  }
  return Response.json(corpo, { headers: SEM_CACHE })
}

const ERRO_DA_CONFIRMACAO = `Digite ${CONFIRMACAO_DA_EXCLUSAO} para confirmar.`

const esquemaDoPedido = z.object({
  confirmacao: z.string({ error: ERRO_DA_CONFIRMACAO }).max(50, ERRO_DA_CONFIRMACAO),
})

export async function pedirExclusao(
  requisicao: Request,
  deps: DependenciasDaExclusao,
): Promise<Response> {
  const lido = await lerCorpo(requisicao, esquemaDoPedido)
  if (!lido.ok) return lido.resposta
  const resultado = await repositorioDeExclusao(deps.d1, deps.contaId).pedir(
    lido.dados.confirmacao,
    deps.agora,
  )
  if (!resultado.ok) {
    switch (resultado.motivo) {
      case 'confirmacao_invalida':
        return erro(422, ERRO_DA_CONFIRMACAO, { confirmacao: ERRO_DA_CONFIRMACAO })
      case 'fundador':
        return erro(403, 'A conta do fundador não pode ser excluída por aqui.')
      case 'conta_inexistente':
        return erro(404, 'Conta não encontrada.')
      case 'pendencias': {
        const pendencias = naTela(resultado.pendencias)
        return Response.json(
          { erro: pendencias[0]?.mensagem ?? 'Ainda não dá para excluir a conta.', pendencias },
          { status: 409 },
        )
      }
    }
  }
  // A marca já está gravada: falhar aqui não desfaz a exclusão (o expurgo apaga as sessões junto
  // com o usuário do login). O erro vai para o log, e a tela segue para fora.
  try {
    await deps.encerrarSessoes()
  } catch (falha) {
    console.error('exclusão da conta: sessões não encerradas', {
      evento: 'exclusao_sessoes_falhou',
      erro: falha instanceof Error ? falha.message.slice(0, 200) : String(falha).slice(0, 200),
    })
  }
  const corpo: PedidoDeExclusaoAceito = {
    ok: true,
    exclusaoPedidaEm: resultado.exclusaoPedidaEm,
    destino: '/',
  }
  return Response.json(corpo, { headers: SEM_CACHE })
}
