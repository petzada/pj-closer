// O agente pode trabalhar agora? (RF15) Adapta a regra herdada dos vendedores
// (`shared/vendedores/vigencia.ts`) à vaga do plano:
//
// - O principal e o adicional comprado à parte no Garimpo (com linha em `adicionais`) seguem a
//   regra herdada, sem mudança.
// - Os outros agentes trabalham enquanto estão vivos (não encerrados), já montados (não
//   `criando`, salvo para conectar o número) e dentro das vagas do plano (`agentesNasVagas`).
//
// A proteção do número (rampa, ritmos, pausas, retomadas) não muda: é por agente, em
// `shared/regras/` e no estado de envio de cada vendedor.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import type { Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import { repositorioDeAdicionais } from '../db/repos/adicionais/adicionais'
import { repositorioDeVendedores, type Vendedor } from '../db/repos/vendedores/vendedores'
import { situacaoDoVendedor, type MotivoDoVendedorParado } from '../vendedores/vigencia'
import { repositorioDeAgentes } from './agentes'
import { AGENTES_DO_PLANO, agentesNasVagas } from './vagas'

/** Quantas vagas de agente a conta tem agora (plano mais adicionais). */
export type VagasDaConta = (d1: D1Database, contaId: IdConta, agora: Instante) => Promise<number>

/**
 * Dublê até o E9.1 gravar o plano da conta: toda conta tem as vagas do Inicial (só o principal).
 * Com ele, nenhum agente além do principal trabalha, o que é o comportamento de hoje.
 */
export const vagasProvisorias: VagasDaConta = async () => AGENTES_DO_PLANO.inicial

export type MotivoDoAgenteParado =
  | MotivoDoVendedorParado
  /** O agente passou das vagas do plano (a conta desceu de plano ou deixou de pagar o adicional). */
  | 'fora_das_vagas'

export type SituacaoDoAgente =
  | { pode: true; vendedor: Vendedor }
  | { pode: false; vendedor: Vendedor | null; motivo: MotivoDoAgenteParado }

/**
 * A situação do agente para trabalhar. `paraConectar`: o agente ainda em criação também pode (ele
 * conecta o número antes de ser ativado).
 */
export async function situacaoDoAgente(
  d1: D1Database,
  contaId: IdConta,
  vendedorId: IdVendedor,
  agora: Instante,
  vagasDaConta: VagasDaConta = vagasProvisorias,
  opcoes: { paraConectar?: boolean } = {},
): Promise<SituacaoDoAgente> {
  const [vendedor, vagaPropria] = await Promise.all([
    repositorioDeVendedores(d1, contaId).obter(vendedorId),
    repositorioDeAdicionais(d1, contaId).doVendedor(vendedorId),
  ])
  if (!vendedor || vendedor.papel === 'principal' || vagaPropria)
    return situacaoDoVendedor(d1, contaId, vendedorId, agora, opcoes)

  if (vendedor.estado === 'encerrado' || vendedor.apagadoEm !== null)
    return { pode: false, vendedor, motivo: 'encerrado' }
  if (vendedor.estado === 'criando' && !opcoes.paraConectar)
    return { pode: false, vendedor, motivo: 'criando' }

  const [agentes, vagas] = await Promise.all([
    repositorioDeAgentes(d1, contaId).doPlano(),
    vagasDaConta(d1, contaId, agora),
  ])
  if (!agentesNasVagas(agentes, vagas).has(vendedor.id))
    return { pode: false, vendedor, motivo: 'fora_das_vagas' }
  return { pode: true, vendedor }
}
