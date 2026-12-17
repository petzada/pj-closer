// O agente pode trabalhar agora? (RF15) Adapta a regra herdada dos vendedores
// (`shared/vendedores/vigencia.ts`) à vaga do plano:
//
// - O principal e o adicional comprado à parte no Garimpo (com linha em `adicionais`) seguem a
//   regra herdada, sem mudança.
// - Os outros agentes trabalham enquanto estão vivos (não encerrados), já montados (não
//   `criando`, salvo para conectar o número) e dentro das vagas do plano (`agentesNasVagas`, com
//   a escolha do gestor na descida de plano).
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

/**
 * Os agentes que o gestor escolheu manter na descida de plano (decisão do fundador), além do
 * principal; `null` quando não escolheu. Sem escolha, param os mais novos (`agentesNasVagas`).
 */
export type EscolhaDaDescida = (
  d1: D1Database,
  contaId: IdConta,
) => Promise<readonly IdVendedor[] | null>

/**
 * Dublê até a escolha ter onde ser gravada (pedido `serial` ao S1, #104): nenhuma conta escolheu,
 * então valem os mais antigos, o comportamento de antes.
 */
export const semEscolhaDaDescida: EscolhaDaDescida = async () => null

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
  opcoes: { paraConectar?: boolean; escolhaDaDescida?: EscolhaDaDescida } = {},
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

  const [agentes, vagas, escolhidos] = await Promise.all([
    repositorioDeAgentes(d1, contaId).doPlano(),
    vagasDaConta(d1, contaId, agora),
    (opcoes.escolhaDaDescida ?? semEscolhaDaDescida)(d1, contaId),
  ])
  if (!agentesNasVagas(agentes, vagas, escolhidos).has(vendedor.id))
    return { pode: false, vendedor, motivo: 'fora_das_vagas' }
  return { pode: true, vendedor }
}
