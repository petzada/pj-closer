// Origem do dado em cada lead (RF59), em `leads.origens_do_dado`, só por `daConta`. As regras ficam
// em `shared/base/origem.ts`.
//
// Duas rotinas podem acrescentar origens ao mesmo lead ao mesmo tempo (o site e a Receita). A
// gravação é condicionada ao valor lido (`origens_do_dado is <lido>`): se outra gravou no meio, lê
// de novo e junta, sem perder a origem da outra.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import {
  juntarOrigens,
  origensDoLead,
  origensExibidas,
  type OrigemExibida,
} from '../../../base/origem'
import type { OrigemDoDado } from '../../../contratos/base'
import type { IdConta } from '../../../contratos/conta'
import { daConta } from '../../dono'
import { leads } from '../../esquema'

/** Ids por consulta e por lote: cabem nos 100 parâmetros do D1. */
const LOTE = 40
/** Tentativas de gravar quando outra gravação muda o lead no meio. */
const TENTATIVAS = 5

const CAMPOS = {
  id: leads.id,
  origem: leads.origem,
  origemDoTelefone: leads.origemDoTelefone,
  cnpj: leads.cnpj,
  decisorNome: leads.decisorNome,
  origensDoDado: leads.origensDoDado,
  /** O texto gravado, como está no banco, para a gravação condicionada. */
  gravado: sql<string | null>`${leads.origensDoDado}`,
}

type LinhaDaOrigem = {
  id: string
  origem: (typeof leads.$inferSelect)['origem']
  origemDoTelefone: (typeof leads.$inferSelect)['origemDoTelefone']
  cnpj: string | null
  decisorNome: string | null
  origensDoDado: OrigemDoDado[] | null
  gravado: string | null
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

/**
 * Grava cada lista só se o lead ainda tem o texto lido, em lotes atômicos. Devolve os ids que não
 * foram gravados (outra gravação mudou o lead no meio).
 */
async function gravarSeNaoMudou(
  d1: D1Database,
  contaId: IdConta,
  mudancas: { id: string; gravado: string | null; origens: OrigemDoDado[] }[],
): Promise<string[]> {
  const escopo = daConta(d1, contaId)
  const perdidas: string[] = []
  for (let i = 0; i < mudancas.length; i += LOTE) {
    const parte = mudancas.slice(i, i + LOTE)
    const [primeira, ...demais] = parte.map(({ id, gravado, origens }) =>
      escopo
        .atualizar(
          leads,
          { origensDoDado: origens },
          and(eq(leads.id, id), sql`${leads.origensDoDado} is ${gravado}`) as SQL,
        )
        .returning({ id: leads.id }),
    )
    const resultados = await escopo.lote([primeira!, ...demais])
    resultados.forEach((linhas, indice) => {
      if ((linhas as unknown[]).length === 0) perdidas.push(parte[indice]!.id)
    })
  }
  return perdidas
}

function igual(a: readonly OrigemDoDado[] | null, b: readonly OrigemDoDado[]): boolean {
  return !!a && a.length === b.length && a.every((origem, i) => origem === b[i])
}

/**
 * Acrescenta origens aos leads da conta (o site leu o e-mail, a Receita enriqueceu, o inbound
 * voltou). Junta com o que o lead já tem, gravado ou tirado das colunas; nunca tira origem, nem
 * quando duas chamadas gravam ao mesmo tempo. Repetir não muda nada. Devolve quantos leads mudaram.
 */
export async function acrescentarOrigens(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
  origens: readonly OrigemDoDado[],
): Promise<number> {
  let pendentes = leadIds
  let mudaram = 0
  for (let tentativa = 0; tentativa < TENTATIVAS && pendentes.length > 0; tentativa += 1) {
    const mudancas = (await linhasDosLeads(d1, contaId, pendentes)).flatMap((linha) => {
      const novas = juntarOrigens(origensDoLead(linha), origens)
      return igual(linha.origensDoDado, novas)
        ? []
        : [{ id: linha.id, gravado: linha.gravado, origens: novas }]
    })
    pendentes = await gravarSeNaoMudou(d1, contaId, mudancas)
    mudaram += mudancas.length - pendentes.length
  }
  if (pendentes.length > 0) {
    throw new Error(`Não deu para gravar a origem de ${pendentes.length} lead(s): tente de novo.`)
  }
  return mudaram
}

/**
 * As origens de cada lead da conta, para a ficha e a exportação (com "Informado pela equipe"). O
 * lead sem a lista gravada sai com a origem tirada das colunas. Lead de outra conta não aparece.
 */
export async function origensDosLeads(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
): Promise<Map<string, OrigemExibida[]>> {
  return new Map(
    (await linhasDosLeads(d1, contaId, leadIds)).map((linha) => [linha.id, origensExibidas(linha)]),
  )
}

/**
 * Grava a lista nos leads da conta que ainda não a têm, tirada das colunas, do mais antigo para o
 * mais novo. Para uma rotina de manutenção acertar os leads antigos aos poucos. Só grava onde a
 * lista continua nula (outra gravação no meio ganha). Devolve quantos foram gravados.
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
  const mudancas = linhas.map((linha) => ({
    id: linha.id,
    gravado: null,
    origens: origensDoLead(linha),
  }))
  const perdidas = await gravarSeNaoMudou(d1, contaId, mudancas)
  return mudancas.length - perdidas.length
}
