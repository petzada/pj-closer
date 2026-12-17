// Teto do que se gasta antes do pagamento (RF4, seção 8; D14.4): leituras de site e redações do
// perfil, por conta e por IP, por dia de Brasília. Por conta: a leitura em `uso_por_dia`
// (`TETO_DE_LEITURAS_DE_SITE_POR_DIA`, decisão do fundador de 17/12/2026) e a redação no teto que
// já existia (`contas.redacoes_no_dia`, `REDACOES_POR_DIA`). Por IP: `uso_por_ip`, com os valores
// abaixo; um IP pode servir várias contas (escritório, celular na operadora), por isso fica acima
// do da conta. A conta consome antes do IP: a unidade da conta volta se a leitura falhar, a do IP
// não (o IP mede tentativas).
import type { IdConta } from '../contratos/conta'
import type { ItemDeUsoPorIp } from '../contratos/onboarding'
import type { Instante } from '../contratos/tempo'
import type { D1Database } from '@cloudflare/workers-types'
import { repositorioDeContas } from '../db/repos/contas/contas'
import { repositorioDeUsoPorDia } from '../db/repos/uso-por-dia/uso-por-dia'
import { repositorioDeUsoPorIp } from '../db/repos/uso-por-ip/uso-por-ip'

/**
 * Tetos por IP e por dia do E2.1. Valores provisórios, a calibrar com o uso (pendência do
 * fundador). O da conversa simulada é do E2.4.
 */
export const TETOS_POR_IP: Pick<Record<ItemDeUsoPorIp, number>, 'leitura_de_site' | 'redacao'> = {
  leitura_de_site: 20,
  redacao: 30,
}

export const MENSAGEM_DO_TETO_DE_LEITURAS =
  'Você chegou ao limite de leituras de site de hoje. Preencha o perfil à mão ou volte amanhã.'
export const MENSAGEM_DO_TETO_DE_REDACOES =
  'Você chegou ao limite de perfis montados pela IA hoje. Volte amanhã.'
export const MENSAGEM_SEM_CHAVE_DO_IP =
  'A leitura do site está fora do ar agora. Tente de novo em alguns minutos ou preencha o perfil à mão.'

export interface DependenciasDoTeto {
  d1: D1Database
  contaId: IdConta
  agora: Instante
  /** IP do pedido (`cf-connecting-ip`). */
  ip: string
  /** `CHAVE_DO_IP`: sem ela, nada com teto por IP roda. */
  chaveDoIp: string | undefined
}

export type Consumo = { ok: true } | { ok: false; motivo: 'teto' | 'sem_chave'; mensagem: string }

/**
 * Consome uma leitura de site: conta (`uso_por_dia`) e IP. Sem `chaveDoIp`, recusa antes de gastar.
 */
export async function consumirLeitura(dependencias: DependenciasDoTeto): Promise<Consumo> {
  const { d1, contaId, agora, ip, chaveDoIp } = dependencias
  if (!chaveDoIp) return { ok: false, motivo: 'sem_chave', mensagem: MENSAGEM_SEM_CHAVE_DO_IP }
  const daConta = repositorioDeUsoPorDia(d1, contaId)
  if (!(await daConta.consumir('leitura_de_site', agora)).permitido) {
    return { ok: false, motivo: 'teto', mensagem: MENSAGEM_DO_TETO_DE_LEITURAS }
  }
  const doIp = repositorioDeUsoPorIp(d1, chaveDoIp)
  if (!(await doIp.consumir(ip, 'leitura_de_site', TETOS_POR_IP.leitura_de_site, agora))) {
    await daConta.devolver('leitura_de_site', agora)
    return { ok: false, motivo: 'teto', mensagem: MENSAGEM_DO_TETO_DE_LEITURAS }
  }
  return { ok: true }
}

/** Devolve a leitura da conta quando o site não pôde ser lido (a do IP fica). */
export async function devolverLeitura(
  dependencias: Pick<DependenciasDoTeto, 'd1' | 'contaId' | 'agora'>,
): Promise<void> {
  await repositorioDeUsoPorDia(dependencias.d1, dependencias.contaId).devolver(
    'leitura_de_site',
    dependencias.agora,
  )
}

/** Consome uma redação pela IA: conta (`registrarRedacao`) e IP. */
export async function consumirRedacao(dependencias: DependenciasDoTeto): Promise<Consumo> {
  const { d1, contaId, agora, ip, chaveDoIp } = dependencias
  if (!chaveDoIp) return { ok: false, motivo: 'sem_chave', mensagem: MENSAGEM_SEM_CHAVE_DO_IP }
  if (!(await repositorioDeContas(d1, contaId).registrarRedacao(agora))) {
    return { ok: false, motivo: 'teto', mensagem: MENSAGEM_DO_TETO_DE_REDACOES }
  }
  const doIp = repositorioDeUsoPorIp(d1, chaveDoIp)
  if (!(await doIp.consumir(ip, 'redacao', TETOS_POR_IP.redacao, agora))) {
    return { ok: false, motivo: 'teto', mensagem: MENSAGEM_DO_TETO_DE_REDACOES }
  }
  return { ok: true }
}
