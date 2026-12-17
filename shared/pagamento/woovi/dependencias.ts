// O que as funções do Pix Automático recebem de fora: banco, cliente da Woovi e plano.
import type { D1Database } from '@cloudflare/workers-types'
import { PLANO_PADRAO, type ConfiguracaoDoPlano } from '../../assinatura'
import type { AmbienteComum } from '../../contratos/ambiente'
import { clienteWoovi, type ClienteWoovi } from './cliente'

export interface DependenciasDoPix {
  d1: D1Database
  /** `null` quando `WOOVI_APP_ID` não está configurado: o código falha com mensagem clara. */
  woovi: ClienteWoovi | null
  plano?: ConfiguracaoDoPlano
}

export class WooviNaoConfigurada extends Error {
  constructor(variavel = 'WOOVI_APP_ID') {
    super(`Pix Automático indisponível: ${variavel} não está configurado.`)
    this.name = 'WooviNaoConfigurada'
  }
}

/**
 * Cliente da Woovi a partir das variáveis do Worker, ou `null` sem `WOOVI_APP_ID`. O endereço vem de
 * `WOOVI_API_URL` (produção, `https://api.woovi.com`, desde a TS7e); sem ela, o padrão do cliente
 * (`WOOVI_URL_PADRAO`), que é o mesmo.
 */
export function clienteDoAmbiente(
  ambiente: Pick<AmbienteComum, 'WOOVI_APP_ID' | 'WOOVI_API_URL'>,
): ClienteWoovi | null {
  const appId = ambiente.WOOVI_APP_ID?.trim()
  const urlBase = ambiente.WOOVI_API_URL?.trim() || undefined
  return appId ? clienteWoovi({ appId, urlBase }) : null
}

export function exigirWoovi(deps: DependenciasDoPix): ClienteWoovi {
  if (!deps.woovi) throw new WooviNaoConfigurada()
  return deps.woovi
}

export function planoDe(deps: DependenciasDoPix): ConfiguracaoDoPlano {
  return deps.plano ?? PLANO_PADRAO
}

/**
 * Nosso identificador da recorrência na Woovi (`correlationID`). Leva a conta para que um aviso de
 * uma recorrência que não chegou a ser vinculada (tempo-limite entre criar e gravar) ainda ache a
 * conta, depois de a recorrência ser conferida na própria Woovi.
 */
export function identificadorDaRecorrencia(contaId: string): string {
  return `pj-closer-${contaId}-${crypto.randomUUID()}`
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const IDENTIFICADOR = new RegExp(`^pj-closer-(.+)-${UUID}$`, 'i')
/** Recorrência de vendedor adicional: `pj-closer-v-<idDoAdicional>-<uuid>` (seção 16). */
const IDENTIFICADOR_DO_ADICIONAL = new RegExp(`^pj-closer-v-(${UUID})-${UUID}$`, 'i')

/**
 * A conta no identificador de uma recorrência da ASSINATURA. A do vendedor adicional
 * (`pj-closer-v-...`) nunca é lida como conta: devolve `null` (quem trata é `adicionalDoIdentificador`).
 */
export function contaDoIdentificador(identificador: string | null): string | null {
  if (!identificador || IDENTIFICADOR_DO_ADICIONAL.test(identificador)) return null
  return identificador.match(IDENTIFICADOR)?.[1] ?? null
}

/** Identificador (`correlationID`) da recorrência de um vendedor adicional, único por recorrência. */
export function identificadorDoAdicional(adicionalId: string): string {
  return `pj-closer-v-${adicionalId}-${crypto.randomUUID()}`
}

/** O adicional no identificador da recorrência, ou `null` se não é de adicional. */
export function adicionalDoIdentificador(identificador: string | null): string | null {
  return identificador?.match(IDENTIFICADOR_DO_ADICIONAL)?.[1]?.toLowerCase() ?? null
}

/**
 * O contrato do mandato (`comment` da recorrência) do vendedor adicional. O Banco Central permite
 * uma recorrência por contrato, não por CPF: cada adicional tem o seu, diferente do da assinatura
 * ("Assinatura mensal PJ Closer") e com menos de 30 caracteres.
 */
export function comentarioDoAdicional(adicionalId: string): string {
  return `PJ Closer vendedor ${adicionalId.slice(0, 8)}`
}

/**
 * Dia da cobrança que a Woovi aceita na jornada "pagamento na aprovação": o dia de hoje em UTC.
 * A Woovi confere `dayGenerateCharge` pelo dia em UTC, não pelo de São Paulo: entre 21h e
 * meia-noite (Brasília) o dia em São Paulo ainda é o anterior e a criação voltava 400
 * ("dayGenerateCharge deve ser 25 se a viagem for PAYMENT_ON_APPROVAL" às 22h de 24/11/2026).
 */
export function diaDaCobrancaNaWoovi(agora: number): number {
  return new Date(agora).getUTCDate()
}
