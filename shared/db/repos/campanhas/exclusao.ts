// Fila de envio da empresa excluída (tema 1, itens 1 e 2, de `docs/prd.md`):
// a empresa oculta sai da fila de qualquer campanha da conta. Usado pela exclusão
// (`shared/db/repos/ocultos/excluir.ts`) e pelo motor, que descarta o item de empresa oculta que
// chegar à vez (`proximoDaFila`, em `./envio.ts`).
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, inArray, ne, type SQL } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { filaDeEnvio } from '../../esquema'

/** D1 aceita no máximo 100 parâmetros por consulta: listas maiores vão em partes. */
const PARTE = 90

/** O que saiu da fila. */
export interface FilaTirada {
  /** Abordagens pendentes apagadas (como o antigo "Tirar da fila"). */
  abordagens: number
  /** Retomadas e acompanhamentos pendentes cancelados (`conversa_encerrada`). */
  retomadas: number
}

/**
 * Tira da fila, em qualquer campanha da conta, os itens PENDENTES dos leads: a abordagem pendente é
 * apagada (como no "Tirar da fila", que este botão substitui) e as retomadas e o acompanhamento
 * pendentes ficam cancelados com o motivo `conversa_encerrada` (a exclusão encerra a conversa). O
 * item que o envio já pegou (`enviando`) não muda: o motor confere a empresa oculta antes de pegar
 * o próximo. Idempotente.
 */
export async function tirarDaFilaOsLeads(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
): Promise<FilaTirada> {
  const escopo = daConta(d1, contaId)
  const unicos = [...new Set(leadIds.filter(Boolean))]
  const tirada: FilaTirada = { abordagens: 0, retomadas: 0 }
  for (let i = 0; i < unicos.length; i += PARTE) {
    const parte = unicos.slice(i, i + PARTE)
    const pendentes = and(
      inArray(filaDeEnvio.leadId, parte),
      eq(filaDeEnvio.estado, 'pendente'),
    ) as SQL
    const [apagadas, canceladas] = await escopo.lote([
      escopo
        .apagar(filaDeEnvio, and(pendentes, eq(filaDeEnvio.tipo, 'abordagem')) as SQL)
        .returning({ id: filaDeEnvio.id }),
      escopo
        .atualizar(
          filaDeEnvio,
          { estado: 'cancelado', motivoDoCancelamento: 'conversa_encerrada', pegoEm: null },
          and(pendentes, ne(filaDeEnvio.tipo, 'abordagem')) as SQL,
        )
        .returning({ id: filaDeEnvio.id }),
    ])
    tirada.abordagens += apagadas.length
    tirada.retomadas += canceladas.length
  }
  return tirada
}
