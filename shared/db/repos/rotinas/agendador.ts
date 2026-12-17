// O agendador do motor está rodando? (T47). O módulo de campanha roda a cada minuto e grava a
// última execução em `rotinas`: se ela ficar para trás mais que `LIMITE_DO_AGENDADOR_MS`, o
// agendador parou. `GET /saude` do motor e `GET /api/saude` da interface respondem 503 nesse caso,
// para um monitor externo vigiar.
import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { MINUTO_MS, type Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { rotinas } from '../../esquema'

/** Sem execução do módulo de campanha há mais que isto, o agendador está parado. */
export const LIMITE_DO_AGENDADOR_MS = 5 * MINUTO_MS

export type SituacaoDoAgendador =
  | { situacao: 'em_dia'; ultimaExecucaoEm: Instante; atrasoMs: number }
  | { situacao: 'atrasado'; ultimaExecucaoEm: Instante; atrasoMs: number; motivo: string }
  /** Nunca rodou neste banco (banco novo, teste de fumaça). Não é tratado como parada. */
  | { situacao: 'sem_registro' }

export async function situacaoDoAgendador(
  d1: D1Database,
  agora: Instante,
): Promise<SituacaoDoAgendador> {
  const linha = await global(d1).primeiro(rotinas, eq(rotinas.modulo, 'campanha'))
  if (!linha) return { situacao: 'sem_registro' }
  const atrasoMs = Math.max(0, agora - linha.ultimaExecucaoEm)
  if (atrasoMs <= LIMITE_DO_AGENDADOR_MS) {
    return { situacao: 'em_dia', ultimaExecucaoEm: linha.ultimaExecucaoEm, atrasoMs }
  }
  return {
    situacao: 'atrasado',
    ultimaExecucaoEm: linha.ultimaExecucaoEm,
    atrasoMs,
    motivo: `O agendador do motor está parado: a última execução foi há ${Math.floor(atrasoMs / MINUTO_MS)} minutos (limite de ${LIMITE_DO_AGENDADOR_MS / MINUTO_MS}).`,
  }
}

const SEM_CACHE = { 'cache-control': 'no-store' }

/**
 * Resposta de saúde para os dois Workers: 200 com o agendador em dia (ou sem registro), 503 com o
 * motivo se ele parou ou se o banco não respondeu. `versao` é o commit publicado (variável
 * `COMMIT`, que o deploy grava): o deploy confere que o Worker no ar responde com o commit que
 * acabou de publicar. Sem a variável (testes, desenvolvimento), vale `null`.
 */
export async function respostaDeSaude(
  d1: D1Database,
  agora: Instante,
  commit?: string,
): Promise<Response> {
  const versao = commit || null
  let agendador: SituacaoDoAgendador
  try {
    agendador = await situacaoDoAgendador(d1, agora)
  } catch (erro) {
    const motivo = `Não foi possível ler o banco: ${(erro instanceof Error ? erro.message : String(erro)).slice(0, 200)}`
    return Response.json({ ok: false, versao, motivo }, { status: 503, headers: SEM_CACHE })
  }
  if (agendador.situacao === 'atrasado') {
    return Response.json(
      { ok: false, versao, motivo: agendador.motivo, agendador },
      { status: 503, headers: SEM_CACHE },
    )
  }
  return Response.json({ ok: true, versao, agendador }, { headers: SEM_CACHE })
}
