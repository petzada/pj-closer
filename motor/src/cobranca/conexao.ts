// Remoção imediata da conexão do WhatsApp quando a conta perde o acesso por estorno.
//
// A rotina de cobrança remove a conexão 7 dias depois do vencimento (`conexoesParaRemover`): é a
// carência para quem deixou de pagar voltar com o mesmo número. No estorno (reembolso feito pelo
// provedor ou contestação perdida) não há volta: a instância no WhatsMiau sai na hora, como no
// reembolso pelo painel (`shared/pagamento/reembolso.ts`), para não ocupar vaga parada.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, gte } from 'drizzle-orm'
import { permissoesDoTrial } from '../../../shared/assinatura/estados'
import type { IdConta } from '../../../shared/contratos/conta'
import type { Instante } from '../../../shared/contratos/tempo'
import type { ProvedorWhatsApp } from '../../../shared/contratos/whatsapp'
import { daConta } from '../../../shared/db/dono'
import { pagamentos } from '../../../shared/db/esquema'
import { repositorioDeAssinaturas } from '../../../shared/db/repos/assinaturas/assinaturas'
import { repositorioDeConexoes } from '../../../shared/db/repos/conexoes/conexoes'
import { vendedorPrincipalDa } from '../../../shared/contratos/vendedor'

/**
 * Remove a conexão viva da conta se ela perdeu o acesso POR ESTORNO: assinatura encerrada e um
 * pagamento devolvido depois do vencimento gravado (a mesma regra de `conexoesDeContasEstornadas`).
 * Encerramento natural segue com os 7 dias de carência, e uma cobrança estornada antes de ser
 * confirmada não conta. Conta isenta, fundador e trial que ainda segura a conexão (no prazo ou nos
 * 7 dias depois) ficam. Só marca como removida depois que o provedor confirma; se ele falhar, o erro
 * sobe para quem chama repetir. Idempotente. Devolve se removeu.
 */
export async function removerConexaoDaContaEncerrada(
  d1: D1Database,
  contaId: IdConta,
  whatsapp: () => Pick<ProvedorWhatsApp, 'removerConexao'>,
  agora: Instante,
): Promise<boolean> {
  // Reembolso da assinatura: saem as conexões de todos os vendedores da conta.
  const conexoes = repositorioDeConexoes(d1, contaId, vendedorPrincipalDa(contaId))
  const vivas = await conexoes.vivasDaConta()
  if (vivas.length === 0) return false
  const resumo = await repositorioDeAssinaturas(d1, contaId).resumo(agora)
  if (resumo.situacao !== 'encerrada') return false
  if (resumo.trial && permissoesDoTrial(resumo.trial.ate, agora).manterConexao) return false
  const vencidaEm = resumo.assinatura?.vencidaEm ?? null
  if (vencidaEm === null) return false
  const estorno = await daConta(d1, contaId).primeiro(
    pagamentos,
    and(eq(pagamentos.estado, 'reembolsado'), gte(pagamentos.reembolsadoEm, vencidaEm)),
  )
  if (!estorno) return false
  for (const viva of vivas) {
    await whatsapp().removerConexao(viva.instancia)
    await conexoes.marcarRemovida(viva.id, agora)
  }
  return true
}
