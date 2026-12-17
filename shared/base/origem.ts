// Origem do dado em cada lead (RF59): Receita, Maps, site, importação ou inbound. Um lead pode juntar
// mais de uma origem (achado no Maps e enriquecido pela Receita). A lista fica em
// `leads.origens_do_dado`, sempre na ordem de `ORIGENS_DO_DADO` e sem repetir.
//
// O lead gravado antes da coluna (ou por quem ainda não a preenche) tem `origens_do_dado` nulo: a
// origem sai das colunas que já existem (`origensDoLead`), sem inventar. O e-mail sozinho não diz a
// origem (pode ser do site ou da Receita) e não entra. `leads.origem_do_telefone` tem padrão
// `'google'` e os criadores da Receita, da planilha e do inbound não o preenchem: o telefone
// `'google'` só vale como Maps no lead que veio do Google.
//
// O telefone digitado à mão pela equipe (`origem_do_telefone = 'usuario'`, da lista antiga de
// contato manual) tem origem própria, "Informado pela equipe" (`equipe`). Ela ainda não está em
// `ORIGENS_DO_DADO` (contrato compartilhado; pendência `serial`): só é tirada da coluna e mostrada,
// nunca gravada em `origens_do_dado`.
import { ORIGENS_DO_DADO, type OrigemDoDado } from '../contratos/base'
import type { OrigemDoTelefone } from '../contratos/busca'
import type { OrigemDoLead } from '../contratos/receita'

/** O que a ficha e a exportação mostram: as origens do contrato mais o telefone da equipe. */
export type OrigemExibida = OrigemDoDado | 'equipe'
const ORDEM_EXIBIDA: readonly OrigemExibida[] = [...ORIGENS_DO_DADO, 'equipe']

/** Nome de cada origem na ficha e na exportação. */
export const NOME_DA_ORIGEM_DO_DADO: Record<OrigemExibida, string> = {
  receita: 'Receita Federal',
  maps: 'Google Maps',
  site: 'Site da empresa',
  importacao: 'Planilha importada',
  inbound: 'Contato recebido',
  equipe: 'Informado pela equipe',
}

const ORIGEM_DO_LEAD: Record<OrigemDoLead, OrigemDoDado> = {
  google: 'maps',
  receita: 'receita',
  planilha: 'importacao',
  inbound: 'inbound',
  site: 'site',
}

/** Só as origens do contrato, na ordem e sem repetir (o que pode ir a `origens_do_dado`). */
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

/** A origem do telefone, quando ela diz algo com certeza. */
function origemDoTelefone(fatos: FatosDaOrigem): OrigemExibida | null {
  switch (fatos.origemDoTelefone) {
    // O padrão da coluna: só é do Maps no lead do Google.
    case 'google':
      return fatos.origem === 'google' ? 'maps' : null
    case 'receita':
      return 'receita'
    case 'site':
      return 'site'
    case 'usuario':
      return 'equipe'
  }
}

/**
 * As origens do contrato que o lead tem: a lista gravada mais o que as colunas dizem com certeza (a
 * origem do lead, a do telefone e a Receita quando há CNPJ ou decisor). É o que se grava.
 */
export function origensDoLead(fatos: FatosDaOrigem): OrigemDoDado[] {
  return juntarOrigens(fatos.origensDoDado, [
    ORIGEM_DO_LEAD[fatos.origem],
    origemDoTelefone(fatos) ?? '',
    ...(fatos.cnpj || fatos.decisorNome ? (['receita'] as const) : []),
  ])
}

/** As origens para a ficha e a exportação: as do contrato mais "Informado pela equipe". */
export function origensExibidas(fatos: FatosDaOrigem): OrigemExibida[] {
  const todas = new Set<OrigemExibida>([...origensDoLead(fatos)])
  const doTelefone = origemDoTelefone(fatos)
  if (doTelefone) todas.add(doTelefone)
  return ORDEM_EXIBIDA.filter((origem) => todas.has(origem))
}

/** As origens em texto, para a ficha e a coluna da exportação ("Google Maps, Receita Federal"). */
export function textoDasOrigens(origens: readonly OrigemExibida[]): string {
  const todas = new Set(origens)
  return ORDEM_EXIBIDA.filter((origem) => todas.has(origem))
    .map((origem) => NOME_DA_ORIGEM_DO_DADO[origem])
    .join(', ')
}
