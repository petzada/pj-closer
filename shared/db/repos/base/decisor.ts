// Grava o decisor do QSA (RF10) nos leads da conta que têm o CNPJ, só por `daConta`. A escolha do
// decisor fica em `shared/base/decisor.ts`; aqui só a gravação em `leads.decisor_nome` e
// `leads.decisor_qualificacao`.
//
// Repetir é seguro: grava o mesmo valor. O QSA muda com a carga mensal, então o decisor novo
// troca o antigo; a empresa que ficou sem sócio pessoa física volta a não ter nome.
import type { D1Database } from '@cloudflare/workers-types'
import { eq, inArray } from 'drizzle-orm'
import type { Decisor } from '../../../base/decisor'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'

export interface DecisorDoCnpj {
  cnpj: string
  decisor: Decisor | null
}

/** Grava o decisor em todos os leads da conta com cada CNPJ. Devolve quantos leads mudaram. */
export async function gravarDecisores(
  d1: D1Database,
  contaId: IdConta,
  decisores: DecisorDoCnpj[],
): Promise<number> {
  const escopo = daConta(d1, contaId)
  let alterados = 0
  for (const { cnpj, decisor } of decisores) {
    const nome = decisor?.nome ?? null
    const qualificacao = decisor?.qualificacao ?? null
    const linhas = await escopo
      .atualizar(
        leads,
        { decisorNome: nome, decisorQualificacao: qualificacao },
        eq(leads.cnpj, cnpj),
      )
      .returning({ id: leads.id })
    alterados += linhas.length
  }
  return alterados
}

/** O decisor gravado nos leads da conta, por CNPJ (o primeiro lead de cada um). */
export async function decisoresGravados(
  d1: D1Database,
  contaId: IdConta,
  cnpjs: string[],
): Promise<Map<string, { nome: string | null; qualificacao: string | null }>> {
  const achados = new Map<string, { nome: string | null; qualificacao: string | null }>()
  const unicos = [...new Set(cnpjs)]
  for (let i = 0; i < unicos.length; i += 90) {
    const linhas = await daConta(d1, contaId).selecionarCampos(
      { cnpj: leads.cnpj, nome: leads.decisorNome, qualificacao: leads.decisorQualificacao },
      leads,
      inArray(leads.cnpj, unicos.slice(i, i + 90)),
    )
    for (const { cnpj, nome, qualificacao } of linhas) {
      if (cnpj && !achados.has(cnpj)) achados.set(cnpj, { nome, qualificacao })
    }
  }
  return achados
}
