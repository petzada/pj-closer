// As dependências das rotas da tela "Agente": a conta e quem decide saem da sessão; o agente é o
// vendedor escolhido no pedido (`?vendedor=` ou o cookie do seletor), conferido contra a conta.
import type { Sessao } from '@/lib/sessao'
import { vendedorDoPedido } from '@/lib/vendedor-atual'
import type { DependenciasDoAgente } from './servico'

export async function dependenciasDoAgente(
  requisicao: Request,
  sessao: Sessao,
): Promise<DependenciasDoAgente> {
  const vendedor = await vendedorDoPedido(requisicao, sessao.ambiente.DB, sessao.contaId)
  return {
    d1: sessao.ambiente.DB,
    contaId: sessao.contaId,
    vendedorId: vendedor.id,
    usuarioId: sessao.usuarioId,
    agora: Date.now(),
    fila: sessao.ambiente.FILA_AVISOS,
  }
}
