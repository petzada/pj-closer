// A escolha dos agentes na descida de plano (decisão do fundador; `design/telas/descida-de-plano.html`).
// Quando o plano novo tem menos vagas, o gestor escolhe quais agentes ficam; o principal nunca para.
// Nada muda antes da data: até lá todos seguem abordando, e a escolha pode ser refeita até a
// véspera. Na data, quem não fica só termina as conversas em andamento (`motor/src/campanha`).
//
// Duas peças ainda são dublês, injetadas aqui:
// - a descida marcada (data e vagas do plano novo) vem do E9.1 (`semDescidaMarcada` até lá);
// - a gravação da escolha espera a coluna da #124 (`gravacaoDaEscolhaIndisponivel` até lá).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../contratos/conta'
import { DIA_MS, type Instante } from '../contratos/tempo'
import type { IdVendedor } from '../contratos/vendedor'
import { meiaNoiteDeBrasilia } from '../regras/brasilia'
import { repositorioDeAgentes } from './agentes'
import { numerosDosAgentes } from './numeros'
import { agentesNasVagas, conferirEscolhaDaDescida, type ProblemaDaEscolhaDaDescida } from './vagas'
import { semEscolhaDaDescida, type EscolhaDaDescida } from './vigencia'

/** A mudança de plano marcada: quando vale e quantas vagas de agente o plano novo tem. */
export interface DescidaDoPlano {
  em: Instante
  vagas: number
}

/** A descida marcada da conta, ou `null` sem mudança de plano para menos vagas. */
export type DescidaMarcada = (
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
) => Promise<DescidaDoPlano | null>

/** Dublê até o E9.1 gravar a troca de plano da fase A: nenhuma conta tem descida marcada. */
export const semDescidaMarcada: DescidaMarcada = async () => null

/** Grava os agentes que ficam (além do principal). Repetir com a mesma lista não muda nada. */
export type GravarEscolhaDaDescida = (
  d1: D1Database,
  contaId: IdConta,
  escolhidos: readonly IdVendedor[],
  agora: Instante,
) => Promise<void>

export class ErroDaDescida extends Error {}

/** Dublê até a coluna da #124: a escolha ainda não tem onde ficar, e a tela diz isso. */
export const gravacaoDaEscolhaIndisponivel: GravarEscolhaDaDescida = async () => {
  throw new ErroDaDescida('A escolha ainda não pode ser salva. Tente de novo mais tarde.')
}

export interface DependenciasDaDescida {
  descidaMarcada?: DescidaMarcada
  escolhaDaDescida?: EscolhaDaDescida
  gravarEscolha?: GravarEscolhaDaDescida
}

export interface AgenteNaDescida {
  id: IdVendedor
  nome: string
  /** Só dígitos com DDI; `null` sem número conectado. */
  numero: string | null
  desde: Instante
  principal: boolean
  /** Fica no plano novo, pela escolha salva ou, sem ela, pelos mais antigos. */
  fica: boolean
}

export interface VisaoDaDescida {
  em: Instante
  vagas: number
  /** Último dia (meia-noite de Brasília) em que a escolha ainda pode mudar: a véspera. */
  mudarAte: Instante
  /** A conta já salvou uma escolha. */
  escolheu: boolean
  /** Há mais agentes que vagas: alguém para. */
  precisaEscolher: boolean
  /** Do mais antigo ao mais novo, o principal primeiro. */
  agentes: AgenteNaDescida[]
}

/** A descida da conta para a tela, ou `null` sem descida marcada (ou já passada). */
export async function visaoDaDescida(
  d1: D1Database,
  contaId: IdConta,
  agora: Instante,
  deps: DependenciasDaDescida = {},
): Promise<VisaoDaDescida | null> {
  const descida = await (deps.descidaMarcada ?? semDescidaMarcada)(d1, contaId, agora)
  if (!descida || descida.em <= agora) return null
  const [agentes, escolhidos, numeros] = await Promise.all([
    repositorioDeAgentes(d1, contaId).doPlano(),
    (deps.escolhaDaDescida ?? semEscolhaDaDescida)(d1, contaId),
    numerosDosAgentes(d1, contaId, agora),
  ])
  const vivos = agentes
    .filter((a) => a.estado !== 'encerrado' && a.apagadoEm === null)
    .sort(
      (a, b) =>
        Number(b.papel === 'principal') - Number(a.papel === 'principal') ||
        a.criadoEm - b.criadoEm,
    )
  const ficam = agentesNasVagas(vivos, descida.vagas, escolhidos)
  const numeroDe = new Map(
    numeros.map((n) => [n.vendedorId, 'numero' in n.numero ? n.numero.numero : null]),
  )
  return {
    em: descida.em,
    vagas: descida.vagas,
    mudarAte: meiaNoiteDeBrasilia(descida.em) - DIA_MS,
    escolheu: escolhidos !== null,
    precisaEscolher: vivos.length > Math.max(1, descida.vagas),
    agentes: vivos.map((a) => ({
      id: a.id,
      nome: a.nome,
      numero: numeroDe.get(a.id) ?? null,
      desde: a.criadoEm,
      principal: a.papel === 'principal',
      fica: ficam.has(a.id),
    })),
  }
}

export type ResultadoDaEscolha =
  | { ok: true; visao: VisaoDaDescida }
  | { ok: false; problema: ProblemaDaEscolhaDaDescida | 'sem_descida' | 'fora_do_prazo' }

/**
 * Salva os agentes que ficam (sem o principal). Confere a escolha contra as vagas do plano novo e o
 * prazo (até a véspera, horário de Brasília); com problema, nada é gravado.
 */
export async function salvarEscolhaDaDescida(
  d1: D1Database,
  contaId: IdConta,
  escolhidos: readonly IdVendedor[],
  agora: Instante,
  deps: DependenciasDaDescida = {},
): Promise<ResultadoDaEscolha> {
  const descida = await (deps.descidaMarcada ?? semDescidaMarcada)(d1, contaId, agora)
  if (!descida || descida.em <= agora) return { ok: false, problema: 'sem_descida' }
  if (agora >= meiaNoiteDeBrasilia(descida.em)) return { ok: false, problema: 'fora_do_prazo' }
  const agentes = await repositorioDeAgentes(d1, contaId).doPlano()
  const conferida = conferirEscolhaDaDescida(agentes, descida.vagas, escolhidos)
  if (!conferida.ok) return { ok: false, problema: conferida.problema }
  await (deps.gravarEscolha ?? gravacaoDaEscolhaIndisponivel)(
    d1,
    contaId,
    [...new Set(escolhidos)],
    agora,
  )
  const visao = await visaoDaDescida(d1, contaId, agora, deps)
  if (!visao) return { ok: false, problema: 'sem_descida' }
  return { ok: true, visao }
}
