// Origem do dado em cada lead (RF59), em `leads.origens_do_dado`, só por `daConta`. As regras ficam
// em `shared/base/origem.ts`.
import type { D1Database } from '@cloudflare/workers-types'
import { asc, eq, inArray, isNull } from 'drizzle-orm'
import { juntarOrigens, origensDoLead } from '../../../base/origem'
import type { OrigemDoDado } from '../../../contratos/base'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'

/** Ids por consulta e por lote: cabem nos 100 parâmetros do D1. */
const LOTE = 50

const CAMPOS = {
  id: leads.id,
  origem: leads.origem,
  origemDoTelefone: leads.origemDoTelefone,
  cnpj: leads.cnpj,
  decisorNome: leads.decisorNome,
  origensDoDado: leads.origensDoDado,
}

type LinhaDaOrigem = {
  id: string
  origem: (typeof leads.$inferSelect)['origem']
  origemDoTelefone: (typeof leads.$inferSelect)['origemDoTelefone']
  cnpj: string | null
  decisorNome: string | null
  origensDoDado: OrigemDoDado[] | null
}

async function linhasDosLeads(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
): Promise<LinhaDaOrigem[]> {
  const unicos = [...new Set(leadIds)]
  const linhas: LinhaDaOrigem[] = []
  for (let i = 0; i < unicos.length; i += LOTE) {
    linhas.push(
      ...(await daConta(d1, contaId).selecionarCampos(
        CAMPOS,
        leads,
        inArray(leads.id, unicos.slice(i, i + LOTE)),
      )),
    )
  }
  return linhas
}

/** Grava as listas que mudaram, em lotes atômicos. Devolve quantos leads mudaram. */
async function gravar(
  d1: D1Database,
  contaId: IdConta,
  mudancas: { id: string; origens: OrigemDoDado[] }[],
): Promise<number> {
  const escopo = daConta(d1, contaId)
  for (let i = 0; i < mudancas.length; i += LOTE) {
    const [primeira, ...demais] = mudancas
      .slice(i, i + LOTE)
      .map(({ id, origens }) =>
        escopo.atualizar(leads, { origensDoDado: origens }, eq(leads.id, id)),
      )
    await escopo.lote([primeira!, ...demais])
  }
  return mudancas.length
}

function igual(a: readonly OrigemDoDado[] | null, b: readonly OrigemDoDado[]): boolean {
  return !!a && a.length === b.length && a.every((origem, i) => origem === b[i])
}

/**
 * Acrescenta origens aos leads da conta (o site leu o e-mail, a Receita enriqueceu, o inbound
 * voltou). Junta com o que o lead já tem, gravado ou tirado das colunas; nunca tira origem. Repetir
 * não muda nada. Devolve quantos leads mudaram.
 */
export async function acrescentarOrigens(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
  origens: readonly OrigemDoDado[],
): Promise<number> {
  const mudancas = (await linhasDosLeads(d1, contaId, leadIds)).flatMap((linha) => {
    const novas = juntarOrigens(origensDoLead(linha), origens)
    return igual(linha.origensDoDado, novas) ? [] : [{ id: linha.id, origens: novas }]
  })
  return gravar(d1, contaId, mudancas)
}

/**
 * As origens de cada lead da conta, para a ficha e a exportação. O lead sem a lista gravada sai
 * com a origem tirada das colunas. Lead de outra conta não aparece.
 */
export async function origensDosLeads(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
): Promise<Map<string, OrigemDoDado[]>> {
  return new Map(
    (await linhasDosLeads(d1, contaId, leadIds)).map((linha) => [linha.id, origensDoLead(linha)]),
  )
}

/**
 * Grava a lista nos leads da conta que ainda não a têm, tirada das colunas, do mais antigo para o
 * mais novo. Para uma rotina de manutenção acertar os leads antigos aos poucos. Devolve quantos
 * foram gravados (0: não falta nenhum).
 */
export async function preencherOrigensFaltantes(
  d1: D1Database,
  contaId: IdConta,
  limite = 200,
): Promise<number> {
  const linhas = await daConta(d1, contaId)
    .selecionarCampos(CAMPOS, leads, isNull(leads.origensDoDado))
    .orderBy(asc(leads.criadoEm), asc(leads.id))
    .limit(limite)
  return gravar(
    d1,
    contaId,
    linhas.map((linha) => ({ id: linha.id, origens: origensDoLead(linha) })),
  )
}
