// Chave de lançamento dos planos Essencial e Completo (`configuracoes.planos`, decisões, seção 20)
// e o plano que vale para a conta. A chave controla só a VENDA (assinar o Completo, subir, descer,
// preços novos e textos). O plano GRAVADO vale sempre: quem paga o Completo tem os benefícios dele
// mesmo com a chave desligada (`planoDaConta`). Desligar a chave nunca tira benefício de ninguém.
//
// O painel muda a chave sem deploy, com auditoria (`mudarChaveDosPlanos`: `ligar_planos` e
// `desligar_planos` em `acoes_administrativas`).
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { completoEmVigor, type PlanoDaAssinatura } from '../../../assinatura/planos'
import {
  CHAVE_DOS_PLANOS,
  VALORES_DA_CHAVE_DOS_PLANOS,
  type ValorDaChaveDosPlanos,
} from '../../../contratos/assinatura'
import type { IdConta } from '../../../contratos/conta'
import type { Instante } from '../../../contratos/tempo'
import { daConta, global } from '../../dono'
import { assinaturas, configuracoes } from '../../esquema'
import { gravarChaveComAuditoria } from './plano-anual'

/** O valor da chave. Sem a linha, ou com um valor desconhecido, `desligado`. */
export async function chaveDosPlanos(d1: D1Database): Promise<ValorDaChaveDosPlanos> {
  const linha = await global(d1).primeiro(configuracoes, eq(configuracoes.chave, CHAVE_DOS_PLANOS))
  const valor = linha?.valor
  return VALORES_DA_CHAVE_DOS_PLANOS.find((v) => v === valor) ?? 'desligado'
}

/** Os dois planos estão valendo? */
export async function planosLigados(d1: D1Database): Promise<boolean> {
  return (await chaveDosPlanos(d1)) === 'ligado'
}

/**
 * O plano que vale para a conta em `agora`, para as cotas e os sites: `completo` com o Completo em
 * vigor (`completoEmVigor`: plano Completo em `agora`, com a descida marcada já aplicada, e a
 * assinatura paga e em dia), com a chave ligada ou desligada. Reserva não paga, teste grátis,
 * vencida, encerrada ou sem assinatura: `essencial`. É a mesma regra do Completo nos sites
 * (`complementoComOPlano`).
 */
export async function planoDaConta(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
): Promise<PlanoDaAssinatura> {
  // Há no máximo uma assinatura por conta (restrição única).
  const assinatura = await daConta(d1, contaId).primeiro(assinaturas)
  if (!assinatura) return 'essencial'
  return completoEmVigor(assinatura, agora) ? 'completo' : 'essencial'
}

/**
 * Liga ou desliga a chave pelo painel, com auditoria (`acoes_administrativas`), numa ida só, como a
 * chave do plano anual. `autor` é a conta do fundador, sempre tirada da sessão. Desligar só para a
 * venda: quem já está no Completo segue com ele (plano, preço, cotas e sites).
 */
export async function mudarChaveDosPlanos(
  d1: D1Database,
  valor: ValorDaChaveDosPlanos,
  autor: string,
  agora: Instante,
  justificativa?: string,
): Promise<void> {
  await gravarChaveComAuditoria(d1, {
    chave: CHAVE_DOS_PLANOS,
    valor,
    tipo: valor === 'ligado' ? 'ligar_planos' : 'desligar_planos',
    autor,
    agora,
    justificativa,
  })
}
