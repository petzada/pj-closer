// Origem do dado em cada lead (RF59): Receita, Maps, site, importação ou inbound. Um lead pode juntar
// mais de uma origem (achado no Maps e enriquecido pela Receita). A lista fica em
// `leads.origens_do_dado`, sempre na ordem de `ORIGENS_DO_DADO` e sem repetir.
//
// O lead gravado antes da coluna (ou por quem ainda não a preenche) tem `origens_do_dado` nulo: a
// origem sai das colunas que já existem (`origemDoLead`), sem inventar. O e-mail sozinho não diz a
// origem (pode ser do site ou da Receita) e não entra.
import { ORIGENS_DO_DADO, type OrigemDoDado } from '../contratos/base'
import type { OrigemDoTelefone } from '../contratos/busca'
import type { OrigemDoLead } from '../contratos/receita'

/** Nome de cada origem na ficha e na exportação. */
export const NOME_DA_ORIGEM_DO_DADO: Record<OrigemDoDado, string> = {
  receita: 'Receita Federal',
  maps: 'Google Maps',
  site: 'Site da empresa',
  importacao: 'Planilha importada',
  inbound: 'Contato recebido',
}

const ORIGEM_DO_LEAD: Record<OrigemDoLead, OrigemDoDado> = {
  google: 'maps',
  receita: 'receita',
  planilha: 'importacao',
  inbound: 'inbound',
  site: 'site',
}

const ORIGEM_DO_TELEFONE: Record<OrigemDoTelefone, OrigemDoDado> = {
  google: 'maps',
  // Informado pelo usuário (lista antiga de contato manual): dado que veio do cliente, como a
  // planilha.
  usuario: 'importacao',
  receita: 'receita',
  site: 'site',
}

/** Junta as listas na ordem de `ORIGENS_DO_DADO`, sem repetir; ignora o que não é origem. */
export function juntarOrigens(
  ...listas: readonly (readonly string[] | null | undefined)[]
): OrigemDoDado[] {
  const todas = new Set(listas.flatMap((lista) => lista ?? []))
  return ORIGENS_DO_DADO.filter((origem) => todas.has(origem))
}

/** O que o lead já tem gravado e de onde se tira a origem quando a lista não foi gravada. */
export interface FatosDaOrigem {
  origem: OrigemDoLead
  origemDoTelefone: OrigemDoTelefone
  /** CNPJ no lead: veio da Receita ou foi enriquecido por ela (R3.8). */
  cnpj: string | null
  /** Decisor do QSA, que só a Receita dá (RF10). */
  decisorNome: string | null
  origensDoDado: readonly OrigemDoDado[] | null
}

/**
 * As origens do lead: a lista gravada mais o que as colunas dizem com certeza (a origem do lead, a
 * do telefone e a Receita quando há CNPJ ou decisor).
 */
export function origensDoLead(fatos: FatosDaOrigem): OrigemDoDado[] {
  return juntarOrigens(fatos.origensDoDado, [
    ORIGEM_DO_LEAD[fatos.origem],
    ORIGEM_DO_TELEFONE[fatos.origemDoTelefone],
    ...(fatos.cnpj || fatos.decisorNome ? (['receita'] as const) : []),
  ])
}

/** As origens em texto, para a ficha e a coluna da exportação ("Google Maps, Receita Federal"). */
export function textoDasOrigens(origens: readonly OrigemDoDado[]): string {
  return juntarOrigens(origens)
    .map((origem) => NOME_DA_ORIGEM_DO_DADO[origem])
    .join(', ')
}
