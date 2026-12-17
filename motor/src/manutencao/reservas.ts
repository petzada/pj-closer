// Ciclo de vida da reserva depois do prazo (`docs/prd.md`, seção 4). A rotina só aplica
// a regra pura `revisarReserva` (`shared/regras/reserva.ts`) às reservas vencidas. Nos 7 dias
// completos da abordagem a regra sempre mantém; depois deles:
// - sem resposta (ou conversa encerrada): libera, e o lead volta à busca de todos;
// - em conversa ativa: mantém, passando a `em_conversa`;
// - venda fechada: passa a `fechada` e sai da busca de todos por 30 dias; vencida, é liberada.
//
// "Vencida" é toda reserva cujo prazo passou ou não existe (`em_conversa` sem prazo: a regra
// confere se a conversa continua ativa; `fechada` antiga sem prazo: ganha os 30 dias). As
// conversas já mudam a reserva na hora em que algo acontece (resposta, fechado, perdido); esta
// rotina cobre o que o tempo resolve sozinho.
//
// Idempotente: cada alteração só vale se a reserva ainda estiver como foi lida (mesma conta, estado
// e início). Se uma conversa mexeu nela no meio do caminho, a alteração não acontece e a reserva é
// revista na próxima execução.
//
// Toda execução revê as reservas `em_conversa` (sem prazo) e quase todas ficam como estão: as
// conversas de um lote vêm numa consulta só, e só a reserva que muda gasta uma alteração. Com uma
// consulta por reserva, as centenas de reservas em conversa levavam mais de 100 s (dez/2026).
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, gt, isNull, lte, or, type SQL } from 'drizzle-orm'
import type { Instante } from '../../../shared/contratos/tempo'
import { entreContas, global, type Linha } from '../../../shared/db/dono'
import { conversas, reservas } from '../../../shared/db/esquema'
import { conversaAtiva, revisarReserva } from '../../../shared/regras/reserva'
import type { Orcamento } from './orcamento'

/**
 * Reservas lidas por lote. As conversas do lote vêm numa consulta com dois parâmetros por reserva
 * (conta e telefone), e o D1 aceita no máximo 100 por consulta.
 */
export const LOTE_DE_RESERVAS = 40

export interface ResultadoDasReservas {
  revistas: number
  liberadas: number
  emConversa: number
  fechadas: number
  /** Ficaram como estavam (ainda em conversa, ou mudaram enquanto a rotina olhava). */
  mantidas: number
}

type Reserva = Linha<typeof reservas>
type Conversa = Linha<typeof conversas>

/** Chave da conversa da conta que reservou, pelo telefone (gravado no mesmo formato da reserva). */
const chave = (contaId: string, telefone: string) => `${contaId}|${telefone}`

/** As conversas das reservas do lote, uma consulta só, pela chave conta + telefone. */
async function conversasDoLote(d1: D1Database, lote: Reserva[]): Promise<Map<string, Conversa>> {
  if (lote.length === 0) return new Map()
  const linhas = await entreContas(
    d1,
    'manutenção: a reserva vencida segue enquanto a conversa da conta que reservou está ativa',
  ).selecionar(
    conversas,
    or(
      ...lote.map((reserva) =>
        and(eq(conversas.contaId, reserva.reservadaPor), eq(conversas.telefone, reserva.telefone)),
      ),
    ) as SQL,
  )
  // A consulta só traz conversas com o telefone de alguma reserva: nenhuma vem sem telefone.
  return new Map(linhas.map((linha) => [chave(linha.contaId, linha.telefone ?? ''), linha]))
}

function vencidas(agora: Instante, depoisDe: string | null): SQL {
  const vencida = or(isNull(reservas.expiraEm), lte(reservas.expiraEm, agora)) as SQL
  return depoisDe === null ? vencida : (and(vencida, gt(reservas.telefone, depoisDe)) as SQL)
}

/** A mesma reserva que foi lida: mesmo telefone, conta, estado e início. */
function comoFoiLida(reserva: Reserva): SQL {
  return and(
    eq(reservas.telefone, reserva.telefone),
    eq(reservas.reservadaPor, reserva.reservadaPor),
    eq(reservas.estado, reserva.estado),
    eq(reservas.reservadaEm, reserva.reservadaEm),
  ) as SQL
}

async function revisar(
  d1: D1Database,
  reserva: Reserva,
  conversa: Conversa | undefined,
  agora: Instante,
): Promise<keyof Omit<ResultadoDasReservas, 'revistas'>> {
  const revisao = revisarReserva(reserva, {
    agora,
    conversaAtiva: conversa ? conversaAtiva(conversa) : false,
    fechado: conversa?.estagio === 'fechado',
  })
  const escopo = global(d1)
  if (revisao.acao === 'manter') return 'mantidas'
  if (revisao.acao === 'liberar') {
    const apagadas = await escopo.apagar(reservas, comoFoiLida(reserva)).returning()
    return apagadas.length > 0 ? 'liberadas' : 'mantidas'
  }
  const { estado } = revisao.reserva
  // `em_conversa` é gravada sem prazo, como faz `marcarEmConversa` (protecao.ts): com o prazo antigo
  // já vencido, outra conta poderia tomar a reserva enquanto a conversa segue ativa.
  const expiraEm = estado === 'em_conversa' ? null : revisao.reserva.expiraEm
  const alteradas = await escopo
    .atualizar(reservas, { estado, expiraEm }, comoFoiLida(reserva))
    .returning()
  if (alteradas.length === 0) return 'mantidas'
  return estado === 'fechada' ? 'fechadas' : 'emConversa'
}

/** Revê as reservas vencidas, em lotes, até acabar ou o orçamento da execução terminar. */
export async function reverReservasVencidas(
  d1: D1Database,
  agora: Instante,
  orcamento: Orcamento,
): Promise<ResultadoDasReservas> {
  const resultado: ResultadoDasReservas = {
    revistas: 0,
    liberadas: 0,
    emConversa: 0,
    fechadas: 0,
    mantidas: 0,
  }
  let depoisDe: string | null = null
  while (orcamento.resta()) {
    const lote: Reserva[] = await global(d1)
      .selecionar(reservas, vencidas(agora, depoisDe))
      .orderBy(asc(reservas.telefone))
      .limit(LOTE_DE_RESERVAS)
    orcamento.gastar()
    const doLote = await conversasDoLote(d1, lote)
    for (const reserva of lote) {
      const conversa = doLote.get(chave(reserva.reservadaPor, reserva.telefone))
      resultado[await revisar(d1, reserva, conversa, agora)] += 1
      resultado.revistas += 1
    }
    if (lote.length < LOTE_DE_RESERVAS) break
    depoisDe = lote[lote.length - 1].telefone
  }
  return resultado
}
