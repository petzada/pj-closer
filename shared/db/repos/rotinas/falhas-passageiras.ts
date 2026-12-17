// Falhas passageiras de uma rotina do motor: um provedor que respondeu 5xx ou não respondeu num
// minuto e voltou no seguinte não é problema, e a rotina tenta de novo sozinha. Só quando a falha
// passageira se repete em `FALHAS_PASSAGEIRAS_PARA_AVISAR` execuções seguidas a rotina lança (e o
// erro vai ao painel e ao Sentry). Um 520 isolado do agentes.chat virava erro no Sentry (
// #323).
//
// O contador fica em `configuracoes` (chave `rotina:<modulo>:falhas_passageiras`), como o das
// falhas do Pix: o valor é o número de execuções seguidas com falha passageira e `atualizado_em` é
// a hora da última. O incremento é um comando só no D1. Sequência parada há mais que
// `JANELA_DAS_FALHAS_PASSAGEIRAS_MS` (a rotina não rodou nesse meio tempo, por exemplo com o
// agendador parado) recomeça do 1. Uma execução sem falha passageira apaga o contador.
import type { D1Database } from '@cloudflare/workers-types'
import { eq, sql } from 'drizzle-orm'
import type { NomeDoModulo } from '../../../contratos/eventos'
import { MINUTO_MS, type Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { configuracoes } from '../../esquema'

/** Execuções seguidas (uma por minuto) com falha passageira até a rotina tratar como erro. */
export const FALHAS_PASSAGEIRAS_PARA_AVISAR = 5
/** Falha passageira com mais que isto desde a anterior começa uma sequência nova. */
export const JANELA_DAS_FALHAS_PASSAGEIRAS_MS = 10 * MINUTO_MS

export function chaveDasFalhasPassageiras(modulo: NomeDoModulo): string {
  return `rotina:${modulo}:falhas_passageiras`
}

/** Registra uma execução com falha passageira. Devolve quantas seguidas há agora. */
export async function registrarFalhaPassageira(
  d1: D1Database,
  modulo: NomeDoModulo,
  agora: Instante,
): Promise<number> {
  const desde = agora - JANELA_DAS_FALHAS_PASSAGEIRAS_MS
  const [linha] = await global(d1)
    .inserir(configuracoes, {
      chave: chaveDasFalhasPassageiras(modulo),
      valor: '1',
      atualizadoEm: agora,
    })
    .onConflictDoUpdate({
      target: configuracoes.chave,
      set: {
        // Texto no banco; a conta é feita lá para o incremento ser atômico.
        valor: sql`case when ${configuracoes.atualizadoEm} < ${desde} then '1'
          else cast(cast(${configuracoes.valor} as integer) + 1 as text) end` as unknown as string,
        atualizadoEm: agora,
      },
    })
    .returning()
  return Number(linha?.valor ?? 1)
}

/** Execução sem falha passageira: a sequência acaba. */
export async function zerarFalhasPassageiras(d1: D1Database, modulo: NomeDoModulo): Promise<void> {
  await global(d1).apagar(configuracoes, eq(configuracoes.chave, chaveDasFalhasPassageiras(modulo)))
}
