// Apoio dos testes da exclusão da conta (repositório, expurgo e rota): grava assinatura e adicional
// com pagamentos, no D1 em memória. Nenhum provedor é chamado.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../../../contratos/conta'
import type { IdVendedor } from '../../../../contratos/vendedor'
import { daConta } from '../../../dono'
import {
  adicionais,
  assinaturas,
  pagamentos,
  pagamentosDeAdicionais,
  vendedores,
} from '../../../esquema'

type EstadoDoPagamento = 'pendente' | 'pago' | 'falhou' | 'reembolsado'

/** Assinatura no cartão (ativa e paga por padrão), com um pagamento por estado pedido. */
export async function assinaturaDeTeste(
  d1: D1Database,
  contaId: IdConta,
  agora: number,
  dados: Partial<typeof assinaturas.$inferInsert> = {},
  estadosDosPagamentos: EstadoDoPagamento[] = ['pago'],
): Promise<{ assinaturaId: string; pagamentoIds: string[] }> {
  const escopo = daConta(d1, contaId)
  const assinaturaId = crypto.randomUUID()
  await escopo.inserir(assinaturas, {
    id: assinaturaId,
    estado: 'ativa',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 9_700,
    iniciadaEm: agora,
    periodoAte: agora + 30 * 86_400_000,
    criadoEm: agora,
    atualizadoEm: agora,
    ...dados,
  })
  const pagamentoIds: string[] = []
  for (const [i, estado] of estadosDosPagamentos.entries()) {
    const id = crypto.randomUUID()
    pagamentoIds.push(id)
    await escopo.inserir(pagamentos, {
      id,
      assinaturaId,
      provedor: 'abacatepay',
      meio: 'cartao',
      idNoProvedor: `cobranca-${id}`,
      valorCentavos: 9_700,
      estado,
      pagoEm: estado === 'pago' || estado === 'reembolsado' ? agora + i : null,
      reembolsadoEm: estado === 'reembolsado' ? agora + i : null,
      criadoEm: agora + i,
      atualizadoEm: agora + i,
    })
  }
  return { assinaturaId, pagamentoIds }
}

/** Vendedor adicional pago (ativo por padrão) com um pagamento por estado pedido. */
export async function adicionalDeTeste(
  d1: D1Database,
  contaId: IdConta,
  agora: number,
  dados: Partial<typeof adicionais.$inferInsert> = {},
  estadosDosPagamentos: EstadoDoPagamento[] = ['pago'],
): Promise<{ adicionalId: string; pagamentoIds: string[] }> {
  const escopo = daConta(d1, contaId)
  const vendedorId = crypto.randomUUID() as IdVendedor
  const adicionalId = crypto.randomUUID()
  await escopo.inserir(vendedores, {
    id: vendedorId,
    papel: 'adicional',
    nome: 'Marketing',
    criadoEm: agora,
    atualizadoEm: agora,
  })
  await escopo.inserir(adicionais, {
    id: adicionalId,
    vendedorId,
    origem: 'paga',
    estado: 'ativo',
    meio: 'cartao',
    provedor: 'abacatepay',
    precoCentavos: 3_700,
    periodoAte: agora + 30 * 86_400_000,
    criadoEm: agora,
    atualizadoEm: agora,
    ...dados,
  })
  const pagamentoIds: string[] = []
  for (const estado of estadosDosPagamentos) {
    const id = crypto.randomUUID()
    pagamentoIds.push(id)
    await escopo.inserir(pagamentosDeAdicionais, {
      id,
      adicionalId,
      provedor: 'abacatepay',
      meio: 'cartao',
      valorCentavos: 3_700,
      estado,
      pagoEm: estado === 'pago' || estado === 'reembolsado' ? agora : null,
      criadoEm: agora,
      atualizadoEm: agora,
    })
  }
  return { adicionalId, pagamentoIds }
}
