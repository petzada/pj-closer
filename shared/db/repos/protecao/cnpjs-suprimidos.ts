// CNPJs suprimidos para sempre (R5.4, R5.5): global e permanente, como a lista de bloqueio. A
// busca e a contagem da Receita tiram estes CNPJs; o pedido de parar na conversa grava aqui (RF7).
import type { D1Database } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import type { MotivoDaSupressao } from '../../../contratos/receita'
import type { Instante } from '../../../contratos/tempo'
import { global } from '../../dono'
import { cnpjsSuprimidos } from '../../esquema'

/** O D1 aceita no máximo 100 parâmetros por consulta. */
const LOTE = 80

/** Suprime o CNPJ. Repetir não muda o motivo nem a data da primeira vez. */
export async function suprimirCnpj(
  d1: D1Database,
  cnpj: string,
  motivo: MotivoDaSupressao,
  agora: Instante,
): Promise<void> {
  await global(d1).inserir(cnpjsSuprimidos, { cnpj, motivo, criadoEm: agora }).onConflictDoNothing()
}

/** Quais destes CNPJs estão suprimidos. */
export async function cnpjsSuprimidosEntre(d1: D1Database, cnpjs: string[]): Promise<Set<string>> {
  const unicos = [...new Set(cnpjs)]
  const suprimidos = new Set<string>()
  for (let i = 0; i < unicos.length; i += LOTE) {
    const linhas = await global(d1).selecionarCampos(
      { cnpj: cnpjsSuprimidos.cnpj },
      cnpjsSuprimidos,
      inArray(cnpjsSuprimidos.cnpj, unicos.slice(i, i + LOTE)),
    )
    for (const linha of linhas) suprimidos.add(linha.cnpj)
  }
  return suprimidos
}

/**
 * Todos os CNPJs suprimidos. A lista é pequena (só pedidos de parar e de apagamento) e entra como
 * exclusão na consulta ao banco da Receita, que fica em outro D1.
 */
export async function todosOsCnpjsSuprimidos(d1: D1Database): Promise<string[]> {
  const linhas = await global(d1).selecionarCampos({ cnpj: cnpjsSuprimidos.cnpj }, cnpjsSuprimidos)
  return linhas.map((linha) => linha.cnpj)
}
