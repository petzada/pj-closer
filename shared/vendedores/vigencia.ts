// O vendedor pode trabalhar agora? (decisões, seção 16)
//
// - O principal trabalha enquanto existir: o que a assinatura deixa ele fazer é conferido à parte,
//   como sempre (`permissoesDaAssinatura`).
// - O adicional só trabalha (inicia mensagens, responde, conecta um número) com o vendedor `ativo`
//   (ou `criando`, só para conectar) e a vaga em vigor AGORA (`adicionalEmVigorAgora`): ativa ou
//   em nova tentativa (`ESTADOS_EM_VIGOR`), com os prazos aplicados em memória até `agora`. A
//   rotina de cobrança só grava o avanço de hora em hora; sem isto, o adicional cancelado ou
//   vencido seguiria prospectando e respondendo por até uma hora. A assinatura em dia também é de
//   quem chama: o adicional segue a assinatura.
// - A suspensão pela equipe é uma marca na CONTA (a pausa `administracao` no estado de envio do
//   principal, posta pelo painel) e vale para todos os vendedores, inclusive o criado depois.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import { vendedorPrincipalDa, type IdVendedor } from '../contratos/vendedor'
import { adicionalEmVigorAgora, avancarAdicional, prazosDoVencido } from '../assinatura/adicional'
import {
  contaSustentaVagaLiberada,
  repositorioDeAdicionais,
} from '../db/repos/adicionais/adicionais'
import { dadosDoAdicional } from '../db/repos/adicionais/cobranca'
import { repositorioDeEnvio } from '../db/repos/campanhas/envio'
import { repositorioDeVendedores, type Vendedor } from '../db/repos/vendedores/vendedores'

export type MotivoDoVendedorParado =
  /** O vendedor não existe nesta conta. */
  | 'inexistente'
  /** Encerrado (fim do período, vencimento, reembolso): não volta. */
  | 'encerrado'
  /** Ainda sendo criado: pode conectar o número, mas não envia nem responde. */
  | 'criando'
  /** A vaga do adicional não está em vigor (pendente, vencida, encerrada ou fora do período). */
  | 'adicional_fora_de_vigor'

export type SituacaoDoVendedor =
  | { pode: true; vendedor: Vendedor }
  | { pode: false; vendedor: Vendedor | null; motivo: MotivoDoVendedorParado }

/**
 * A situação do vendedor para trabalhar. `paraConectar`: o vendedor ainda em criação também pode
 * (a página de criação conecta o número antes de ativar o agente).
 */
export async function situacaoDoVendedor(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
  opcoes: { paraConectar?: boolean } = {},
): Promise<SituacaoDoVendedor> {
  const vendedor = await repositorioDeVendedores(d1, contaId).obter(vendedorId)
  if (!vendedor) return { pode: false, vendedor: null, motivo: 'inexistente' }
  if (vendedor.estado === 'encerrado' || vendedor.apagadoEm !== null)
    return { pode: false, vendedor, motivo: 'encerrado' }
  if (vendedor.papel === 'principal') return { pode: true, vendedor }
  if (vendedor.estado === 'criando' && !opcoes.paraConectar)
    return { pode: false, vendedor, motivo: 'criando' }
  const adicional = await repositorioDeAdicionais(d1, contaId).doVendedor(vendedorId)
  if (!adicional || !adicionalEmVigorAgora(dadosDoAdicional(adicional), agora))
    return { pode: false, vendedor, motivo: 'adicional_fora_de_vigor' }
  // A vaga liberada não tem cobrança: vale só enquanto a conta tem acesso (trial vencido, não).
  if (adicional.origem === 'liberada' && !(await contaSustentaVagaLiberada(d1, contaId, agora)))
    return { pode: false, vendedor, motivo: 'adicional_fora_de_vigor' }
  return { pode: true, vendedor }
}

/**
 * A pessoa pode responder pela plataforma nas conversas deste vendedor? Com o vendedor em vigor,
 * sim; com o adicional vencido, só nos 3 primeiros dias depois do vencimento (seção 16, regra 3).
 * Depois disso, e com o vendedor encerrado, só lê. A assinatura da conta é de quem chama.
 */
export async function podeResponderPelaPlataforma(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
): Promise<boolean> {
  const situacao = await situacaoDoVendedor(d1, contaId, vendedorId, agora)
  if (situacao.pode) return true
  if (situacao.motivo !== 'adicional_fora_de_vigor') return false
  const adicional = await repositorioDeAdicionais(d1, contaId).doVendedor(vendedorId)
  if (!adicional || adicional.origem !== 'paga') return false
  const atual = avancarAdicional(dadosDoAdicional(adicional), agora).adicional
  return atual.estado === 'vencido' && agora < prazosDoVencido(atual, agora).leituraAte
}

/**
 * A equipe suspendeu a conta (pausa `administracao` no estado de envio do principal)? Vale para
 * todos os vendedores da conta.
 */
export async function contaSuspensaPelaEquipe(d1: D1Database, contaId: IdConta): Promise<boolean> {
  const estado = await repositorioDeEnvio(d1, contaId, vendedorPrincipalDa(contaId)).obterEstado()
  return Boolean(estado?.pausado && estado.motivoDaPausa === 'administracao')
}
