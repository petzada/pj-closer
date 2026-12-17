// Painel administrativo: o cartão "Base da Receita" de /admin/motor (R6.6). Lê o histórico das
// cargas mensais (`cargas`, no banco da Receita) pela porta `daReceita`. Só lê; dado público, sem
// conta.
//
// Antes da primeira carga a tabela pode nem existir (as migrations da Receita sobem junto com a
// carga): aí o cartão diz que não há carga, sem quebrar a página.
import type { D1Database } from '@cloudflare/workers-types'
import { desc } from 'drizzle-orm'
import type { ResultadoDaCarga } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { daReceita } from '../../dono'
import { cargas } from '../../receita/esquema'

/** Quantas cargas a tabela "Últimas cargas" mostra. */
export const CARGAS_NO_PAINEL = 6

export interface CargaNoPainel {
  id: number
  /** Mês da base da Receita (`AAAA-MM`). */
  mes: string
  inicioEm: Instante
  fimEm: Instante | null
  resultado: ResultadoDaCarga
  totalDeEmpresas: number | null
  telefonesDeContadorRemovidos: number | null
  /** Motivo da falha ou da recusa, em português. */
  falha: string | null
}

export interface BaseDaReceitaNoPainel {
  /** A última carga `ok`: é a base em uso. `null` antes da primeira. */
  emUso: CargaNoPainel | null
  /** A carga mais recente, de qualquer resultado. */
  ultima: CargaNoPainel | null
  /** A última carga que falhou ou foi recusada. */
  ultimaFalha: CargaNoPainel | null
  /** As mais recentes primeiro, até `CARGAS_NO_PAINEL`. */
  cargas: CargaNoPainel[]
}

const VAZIA: BaseDaReceitaNoPainel = { emUso: null, ultima: null, ultimaFalha: null, cargas: [] }

/** A tabela `cargas` ainda não existe no banco da Receita (antes da primeira carga). */
function semTabela(erro: unknown): boolean {
  const texto = erro instanceof Error ? `${erro.message} ${String(erro.cause ?? '')}` : String(erro)
  return /no such table/i.test(texto)
}

const ehFalha = (carga: CargaNoPainel) =>
  carga.resultado === 'falhou' || carga.resultado === 'recusada'

/** O que o cartão "Base da Receita" mostra. */
export async function baseDaReceitaNoPainel(receita: D1Database): Promise<BaseDaReceitaNoPainel> {
  let linhas: CargaNoPainel[]
  try {
    // O histórico é pequeno (uma carga por mês, mais as tentativas): ler tudo acha a última `ok`
    // e a última falha mesmo fora das que a tabela mostra.
    linhas = (await daReceita(receita)
      .selecionar(cargas)
      .orderBy(desc(cargas.inicioEm), desc(cargas.id))
      .limit(500)) as CargaNoPainel[]
  } catch (erro) {
    if (semTabela(erro)) return VAZIA
    throw erro
  }
  return {
    emUso: linhas.find((carga) => carga.resultado === 'ok') ?? null,
    ultima: linhas[0] ?? null,
    ultimaFalha: linhas.find(ehFalha) ?? null,
    cargas: linhas.slice(0, CARGAS_NO_PAINEL),
  }
}
