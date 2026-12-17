// Subida para o plano Completo no meio do ciclo (decisões, seção 20). Abrir a subida é venda: só
// com a chave `configuracoes.planos` ligada (a confirmação de uma subida já paga não depende dela).
// Só no cartão: o valor proporcional sai do servidor (`valorDaSubidaAgora`), nunca do corpo do
// pedido; o corpo traz só o valor que a tela mostrou, para conferir. O `contaId` vem da sessão.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import type { Instante } from '@shared/contratos/tempo'
import type { ApiDaAbacatePay } from '@shared/pagamento/abacatepay/cliente'
import {
  subidaEmAberto,
  subirParaOCompletoNoCartao,
  type MotivoDaSubidaNegada,
} from '@shared/pagamento/abacatepay/cartao'

export interface DependenciasDaSubida {
  d1: D1Database
  contaId: IdConta
  agora: Instante
  api: () => ApiDaAbacatePay
}

const MOTIVOS: Record<MotivoDaSubidaNegada, string> = {
  planos_desligados: 'O plano Completo não está disponível no momento.',
  sem_assinatura_em_dia: 'Sua assinatura não está em dia. Assine o Completo direto.',
  isenta: 'Esta conta não paga plano.',
  aguardando_pagamento: 'Sua assinatura ainda não foi paga.',
  renovacao_recusada: 'Pague a renovação antes de mudar de plano.',
  pagamento_pendente: 'Já existe um pagamento em processamento. Aguarde alguns instantes.',
  cancelada: 'Sua assinatura está cancelada. Desfaça o cancelamento antes de mudar de plano.',
  pix_precisa_de_autorizacao_nova:
    'No Pix Automático a mudança de plano ainda não está disponível. Use o cartão.',
  ja_completo: 'Você já está no plano Completo.',
  abaixo_do_minimo: 'Seu período já está no fim. Você pode mudar de plano na renovação.',
  menos_de_um_dia: 'Falta menos de um dia para a sua próxima cobrança. Suba depois dela.',
  // Só na confirmação de uma diferença já paga (a tela recebe `devolver`); fica aqui pelo tipo.
  periodo_mudou: 'Sua cobrança mudou de período. Tente de novo.',
}

/**
 * GET /api/assinatura/subida
 * 200 `{ pode: true, ciclo, precoDeHojeCentavos, acrescimoCentavos, precoDepoisCentavos,
 * proximaCobrancaEm, valorAgoraCentavos, contados: { unidade, quantidade }, finalDoCartao }`
 * ou `{ pode: false, motivo, erro }`. Não cobra nada.
 */
export async function lerSubida(deps: Omit<DependenciasDaSubida, 'api'>): Promise<Response> {
  const r = await subidaEmAberto(deps.d1, deps.contaId, deps.agora)
  return Response.json(r.pode ? r : { ...r, erro: MOTIVOS[r.motivo] })
}

/**
 * POST /api/assinatura/subida   `{ valorCentavos }` (obrigatório: o valor que a tela mostrou)
 * 200 `{ resultado: 'subiu' }` · 202 `{ resultado: 'processando' }` · 402 `{ resultado:
 * 'recusado', erro }` · 409 `{ resultado: 'negada', motivo, erro }`, `{ resultado: 'devolver',
 * erro }` (pago, mas a subida já não cabia: o valor será devolvido) ou `{ resultado:
 * 'em_andamento' | 'valor_mudou' | 'sem_cartao', erro }` (`valor_mudou` traz `valorCentavos`) ·
 * 429 `{ resultado: 'limite', erro, liberaEm }` · 400 `{ erro }` (corpo inválido ou sem
 * `valorCentavos`) · 502 sem a AbacatePay.
 */
export async function subir(requisicao: Request, deps: DependenciasDaSubida): Promise<Response> {
  let corpo: Record<string, unknown>
  try {
    const texto = await requisicao.text()
    const lido: unknown = texto.trim() ? JSON.parse(texto) : {}
    if (!lido || typeof lido !== 'object') throw new Error('corpo')
    corpo = lido as Record<string, unknown>
  } catch {
    return Response.json({ erro: 'Pedido inválido.' }, { status: 400 })
  }
  // Sem o valor mostrado não há o que conferir: nada é cobrado às cegas.
  if (typeof corpo.valorCentavos !== 'number' || !Number.isInteger(corpo.valorCentavos)) {
    return Response.json({ erro: 'Informe o valor mostrado na tela.' }, { status: 400 })
  }
  let r: Awaited<ReturnType<typeof subirParaOCompletoNoCartao>>
  try {
    r = await subirParaOCompletoNoCartao(
      { d1: deps.d1, api: deps.api() },
      { contaId: deps.contaId, valorMostrado: corpo.valorCentavos, agora: deps.agora },
    )
  } catch (erro) {
    console.error('subida ao Completo: AbacatePay', {
      erro: erro instanceof Error ? erro.name : 'desconhecido',
    })
    return Response.json(
      { erro: 'Pagamento no cartão indisponível no momento. Tente mais tarde.' },
      { status: 502 },
    )
  }
  switch (r.resultado) {
    case 'subiu':
      return Response.json(r)
    case 'processando':
      return Response.json(r, { status: 202 })
    case 'recusado':
      return Response.json(r, { status: 402 })
    case 'limite':
      return Response.json(r, { status: 429 })
    case 'negada':
      return Response.json({ ...r, erro: MOTIVOS[r.motivo] }, { status: 409 })
    default:
      return Response.json(r, { status: 409 })
  }
}
