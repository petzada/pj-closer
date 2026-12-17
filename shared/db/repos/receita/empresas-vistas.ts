// CNPJs que a conta já viu numa busca da Receita (R6.1). A busca seguinte pula estes, e por isso
// "repetir" traz as 60 empresas seguintes. Guarda só o CNPJ, com retenção de 30 dias.
import type { D1Database } from '@cloudflare/workers-types'
import { inArray, lte } from 'drizzle-orm'
import type { IdConta } from '../../../contratos/conta'
import { RETENCAO_DAS_EMPRESAS_VISTAS_DIAS } from '../../../contratos/receita'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { daConta, entreContas } from '../../dono'
import { empresasVistas } from '../../esquema'

/** O D1 aceita no máximo 100 parâmetros por consulta. */
const LOTE = 30

function emLotes<T>(lista: T[], tamanho = LOTE): T[][] {
  const lotes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho))
  return lotes
}

/** Marca os CNPJs como vistos pela conta. Repetir não muda a data da primeira vez. */
export async function registrarEmpresasVistas(
  d1: D1Database,
  contaId: IdConta,
  cnpjs: string[],
  agora: Instante,
): Promise<void> {
  const escopo = daConta(d1, contaId)
  for (const lote of emLotes([...new Set(cnpjs)])) {
    await escopo
      .inserir(
        empresasVistas,
        lote.map((cnpj) => ({ cnpj, criadoEm: agora })),
      )
      .onConflictDoNothing()
  }
}

/** Quais destes CNPJs a conta já viu. */
export async function cnpjsJaVistos(
  d1: D1Database,
  contaId: IdConta,
  cnpjs: string[],
): Promise<Set<string>> {
  const escopo = daConta(d1, contaId)
  const vistos = new Set<string>()
  for (const lote of emLotes([...new Set(cnpjs)])) {
    const linhas = await escopo.selecionarCampos(
      { cnpj: empresasVistas.cnpj },
      empresasVistas,
      inArray(empresasVistas.cnpj, lote),
    )
    for (const linha of linhas) vistos.add(linha.cnpj)
  }
  return vistos
}

/** Todos os CNPJs vistos pela conta (para excluir na consulta à base, que fica em outro D1). */
export async function todosOsCnpjsVistos(d1: D1Database, contaId: IdConta): Promise<string[]> {
  const linhas = await daConta(d1, contaId).selecionarCampos(
    { cnpj: empresasVistas.cnpj },
    empresasVistas,
  )
  return linhas.map((linha) => linha.cnpj)
}

/** Rotina de manutenção: tira o que passou de 30 dias, em todas as contas. Devolve quantos saíram. */
export async function expurgarEmpresasVistas(d1: D1Database, agora: Instante): Promise<number> {
  const limite = agora - RETENCAO_DAS_EMPRESAS_VISTAS_DIAS * DIA_MS
  const apagadas = await entreContas(d1, 'manutenção: retenção de 30 dias das empresas vistas')
    .apagar(empresasVistas, lte(empresasVistas.criadoEm, limite))
    .returning({ cnpj: empresasVistas.cnpj })
  return apagadas.length
}
