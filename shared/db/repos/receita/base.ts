// Leitura do banco da Receita (`pj-closer-receita`, binding `RECEITA`), só pela porta `daReceita`.
// Dado público e global: não há conta aqui. As exclusões da conta (empresas vistas, bloqueios,
// reservas, cache de WhatsApp) ficam no banco principal, que é outro D1: quem chama lê os
// candidatos em blocos e filtra lá (`shared/receita/busca/busca.ts`).
//
// O D1 aceita no máximo 100 parâmetros por consulta: as listas grandes (CNPJs) vão em partes.
import type { D1Database } from '@cloudflare/workers-types'
import { and, asc, desc, eq, gte, inArray, like, or, sql, type SQL } from 'drizzle-orm'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import type {
  Atividade,
  JanelaDeAbertura,
  Municipio,
  PorteDaReceita,
} from '../../../contratos/receita'
import { DIA_MS, type Instante } from '../../../contratos/tempo'
import { daReceita } from '../../dono'
import { cargas, cnaes, empresas, municipios } from '../../receita/esquema'

/** CNPJs por consulta, com folga para os filtros (CNAEs, portes, município) da mesma consulta. */
const PARTE = 80

function emPartes<T>(lista: T[], tamanho = PARTE): T[][] {
  const partes: T[][] = []
  for (let i = 0; i < lista.length; i += tamanho) partes.push(lista.slice(i, i + tamanho))
  return partes
}

/**
 * Minúsculo, sem acentos, só letras, dígitos e espaços simples (`Santo  André` → `santo andre`).
 * Sem `%` nem `_`: o resultado vai direto num `like`.
 */
export function normalizarNome(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const MUNICIPIO = { codigo: municipios.codigo, nome: municipios.nome, uf: municipios.uf }

// ---------------------------------------------------------------------------------------------
// Municípios
// ---------------------------------------------------------------------------------------------

/**
 * Autocompletar de cidade: casa o começo do nome (sem acento e sem caixa). Aceita "Santo André
 * SP", "santo andre/sp" ou "santo andre - sp": a UF no fim filtra. Os de nome mais curto primeiro
 * ("São Paulo" antes de "São Paulo das Missões").
 */
export async function buscarMunicipios(
  receita: D1Database,
  texto: string,
  limite = 10,
): Promise<Municipio[]> {
  const inteiro = normalizarNome(texto)
  const consultar = (nome: string, uf: string | null) =>
    daReceita(receita)
      .selecionarCampos(
        MUNICIPIO,
        municipios,
        and(like(municipios.nomeNormalizado, `${nome}%`), uf ? eq(municipios.uf, uf) : undefined),
      )
      .orderBy(sql`length(${municipios.nomeNormalizado})`, asc(municipios.nomeNormalizado))
      .limit(limite)
  const comUf = /^(.*\S) ([a-z]{2})$/.exec(inteiro)
  if (comUf && UFS.has(comUf[2]!.toUpperCase()) && comUf[1]!.length >= 2) {
    const achados = await consultar(comUf[1]!, comUf[2]!.toUpperCase())
    if (achados.length > 0) return achados
  }
  if (inteiro.length < 2) return []
  return consultar(inteiro, null)
}

const UFS = new Set(
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),
)

/** O município pelo nome (qualquer grafia) e pela UF, ou `null`. */
export async function municipioPorNomeEUf(
  receita: D1Database,
  nome: string,
  uf: string,
): Promise<Municipio | null> {
  const [achado] = await daReceita(receita)
    .selecionarCampos(
      MUNICIPIO,
      municipios,
      and(
        eq(municipios.nomeNormalizado, normalizarNome(nome)),
        eq(municipios.uf, uf.trim().toUpperCase()),
      ),
    )
    .limit(1)
  return achado ?? null
}

/** Os municípios pedidos, pelo código da Receita. */
export async function municipiosPorCodigos(
  receita: D1Database,
  codigos: string[],
): Promise<Map<string, Municipio>> {
  const achados = new Map<string, Municipio>()
  for (const parte of emPartes([...new Set(codigos)])) {
    const linhas = await daReceita(receita).selecionarCampos(
      MUNICIPIO,
      municipios,
      inArray(municipios.codigo, parte),
    )
    for (const linha of linhas) achados.set(linha.codigo, linha)
  }
  return achados
}

export async function municipioPorCodigo(
  receita: D1Database,
  codigo: string,
): Promise<Municipio | null> {
  return (await municipiosPorCodigos(receita, [codigo])).get(codigo) ?? null
}

// ---------------------------------------------------------------------------------------------
// Atividades (CNAE)
// ---------------------------------------------------------------------------------------------

const ATIVIDADE = { cnae: cnaes.codigo, descricao: cnaes.descricao }

/**
 * Filtro opcional das atividades: só as que têm empresa aberta a partir de `desde` (pelo índice
 * `empresas_cnae_idx`). A tabela `cnaes` traz códigos que ninguém mais usa (a 9609-2/01,
 * "Clínicas de estética e similares", tem zero empresas): sugeridos sozinhos, a busca dá zero.
 */
export interface FiltroDeAtividades {
  comEmpresasDesde?: Instante
}

function comEmpresas(filtro: FiltroDeAtividades | undefined): SQL | undefined {
  if (filtro?.comEmpresasDesde === undefined) return undefined
  return sql`exists (select 1 from ${empresas} where ${empresas.cnae} = ${cnaes.codigo} and ${empresas.abertaEm} >= ${filtro.comEmpresasDesde})`
}

/**
 * Busca na lista de CNAEs, para a escolha manual: pelo começo do código (só dígitos) ou por
 * palavras da descrição (todas precisam aparecer, sem acento e sem caixa).
 */
export async function buscarCnaes(
  receita: D1Database,
  texto: string,
  limite = 20,
  filtro?: FiltroDeAtividades,
): Promise<Atividade[]> {
  const digitos = texto.replace(/[\s./-]/g, '')
  if (/^\d{2,7}$/.test(digitos)) {
    return daReceita(receita)
      .selecionarCampos(
        ATIVIDADE,
        cnaes,
        and(like(cnaes.codigo, `${digitos}%`), comEmpresas(filtro)),
      )
      .orderBy(asc(cnaes.codigo))
      .limit(limite)
  }
  const palavras = normalizarNome(texto)
    .split(' ')
    .filter((palavra) => palavra.length >= 2)
    .slice(0, 6)
  if (palavras.length === 0) return []
  return daReceita(receita)
    .selecionarCampos(
      ATIVIDADE,
      cnaes,
      and(...palavras.map((p) => descricaoContem(p)), comEmpresas(filtro)),
    )
    .orderBy(sql`length(${cnaes.descricao})`, asc(cnaes.codigo))
    .limit(limite)
}

/** A descrição contém a palavra, ignorando acentos comuns e caixa. */
function descricaoContem(palavra: string): SQL {
  return sql`${semAcentos(sql`lower(${cnaes.descricao})`)} like ${`%${palavra}%`}`
}

/**
 * `replace` encadeado para as vogais acentuadas e o `ç` (o SQLite não tem `unaccent`). As trocas
 * são constantes e entram como literais: como parâmetros, cada palavra gastaria 26 dos 100 que o
 * D1 aceita por consulta, e uma busca com 4 palavras passava do limite.
 */
function semAcentos(expressao: SQL): SQL {
  const trocas: [string, string][] = [
    ['á', 'a'],
    ['à', 'a'],
    ['â', 'a'],
    ['ã', 'a'],
    ['é', 'e'],
    ['ê', 'e'],
    ['í', 'i'],
    ['ó', 'o'],
    ['ô', 'o'],
    ['õ', 'o'],
    ['ú', 'u'],
    ['ü', 'u'],
    ['ç', 'c'],
  ]
  return trocas.reduce<SQL>(
    (atual, [de, para]) => sql`replace(${atual}, ${sql.raw(`'${de}'`)}, ${sql.raw(`'${para}'`)})`,
    expressao,
  )
}

/**
 * Candidatas para a sugestão da IA: CNAEs cuja descrição tem alguma das palavras do nicho.
 * Palavras curtas (até 3 letras) ficam de fora, e cada palavra entra também sem o fim (radical),
 * para "barbearias" achar "barbearia".
 */
export async function cnaesParecidos(
  receita: D1Database,
  nicho: string,
  limite = 60,
  filtro?: FiltroDeAtividades,
): Promise<Atividade[]> {
  const radicais = [
    ...new Set(
      normalizarNome(nicho)
        .split(' ')
        .filter((palavra) => palavra.length >= 4)
        .map((palavra) => (palavra.length > 6 ? palavra.slice(0, -2) : palavra)),
    ),
  ].slice(0, 6)
  if (radicais.length === 0) return []
  return daReceita(receita)
    .selecionarCampos(
      ATIVIDADE,
      cnaes,
      and(or(...radicais.map((r) => descricaoContem(r))), comEmpresas(filtro)),
    )
    .orderBy(asc(cnaes.codigo))
    .limit(limite)
}

/** Quantas empresas de cada CNAE abriram a partir de `desde` (só os que têm alguma). */
export async function aberturasPorCnae(
  receita: D1Database,
  codigos: string[],
  desde: Instante,
): Promise<Map<string, number>> {
  const contagem = new Map<string, number>()
  for (const parte of emPartes([...new Set(codigos)])) {
    const linhas = await daReceita(receita)
      .selecionarCampos(
        { cnae: empresas.cnae, total: sql<number>`count(*)` },
        empresas,
        and(inArray(empresas.cnae, parte), gte(empresas.abertaEm, desde)),
      )
      .groupBy(empresas.cnae)
    for (const linha of linhas) contagem.set(linha.cnae, Number(linha.total))
  }
  return contagem
}

/** As atividades pedidas, pelo código, na ordem pedida. As que não existem ficam de fora. */
export async function cnaesPorCodigos(
  receita: D1Database,
  codigos: string[],
  filtro?: FiltroDeAtividades,
): Promise<Atividade[]> {
  const unicos = [...new Set(codigos)]
  if (unicos.length === 0) return []
  const achados = new Map<string, Atividade>()
  for (const parte of emPartes(unicos)) {
    for (const linha of await daReceita(receita).selecionarCampos(
      ATIVIDADE,
      cnaes,
      and(inArray(cnaes.codigo, parte), comEmpresas(filtro)),
    )) {
      achados.set(linha.cnae, linha)
    }
  }
  return unicos.flatMap((codigo) => achados.get(codigo) ?? [])
}

// ---------------------------------------------------------------------------------------------
// Cargas
// ---------------------------------------------------------------------------------------------

/** Mês (`AAAA-MM`) da última carga que entrou no lugar (`ok`), ou `null` antes da primeira. */
export async function mesDaBase(receita: D1Database): Promise<string | null> {
  const [linha] = await daReceita(receita)
    .selecionarCampos({ mes: cargas.mes }, cargas, eq(cargas.resultado, 'ok'))
    .orderBy(desc(cargas.inicioEm), desc(cargas.id))
    .limit(1)
  return linha?.mes ?? null
}

// ---------------------------------------------------------------------------------------------
// Empresas
// ---------------------------------------------------------------------------------------------

export type EmpresaDaBase = typeof empresas.$inferSelect

export interface FiltroDeEmpresas {
  cnaes: string[]
  municipio: string
  janelaDias: JanelaDeAbertura
  portes: PorteDaReceita[]
}

/** Início da janela de abertura: quem abriu a partir daqui entra. */
export function inicioDaJanela(agora: Instante, janelaDias: number): Instante {
  return agora - janelaDias * DIA_MS
}

/**
 * Um bloco de candidatas da busca, na ordem do índice `empresas_busca_idx`: com celular primeiro
 * e, dentro disso, da mais recente para a mais antiga (R2.10). O CNPJ desempata, para a ordem ser
 * estável entre os blocos.
 */
export async function blocoDeCandidatas(
  receita: D1Database,
  filtro: FiltroDeEmpresas,
  agora: Instante,
  pular: number,
  tamanho: number,
): Promise<EmpresaDaBase[]> {
  return daReceita(receita)
    .selecionar(
      empresas,
      and(
        eq(empresas.municipio, filtro.municipio),
        inArray(empresas.cnae, filtro.cnaes),
        gte(empresas.abertaEm, inicioDaJanela(agora, filtro.janelaDias)),
        inArray(empresas.porte, filtro.portes),
      ),
    )
    .orderBy(desc(empresas.temCelular), desc(empresas.abertaEm), asc(empresas.cnpj))
    .limit(tamanho)
    .offset(pular)
}

/** As empresas pedidas, pelo CNPJ (as que saíram da base na carga seguinte não voltam). */
export async function empresasPorCnpjs(
  receita: D1Database,
  cnpjs: string[],
): Promise<Map<string, EmpresaDaBase>> {
  const achadas = new Map<string, EmpresaDaBase>()
  for (const parte of emPartes([...new Set(cnpjs)])) {
    for (const linha of await daReceita(receita).selecionar(
      empresas,
      inArray(empresas.cnpj, parte),
    )) {
      achadas.set(linha.cnpj, linha)
    }
  }
  return achadas
}

// ---------------------------------------------------------------------------------------------
// Contagens (tamanho do mercado, R7.2 e R8.6): só tiram os CNPJs suprimidos
// ---------------------------------------------------------------------------------------------

/** Uma coluna de `empresas` num filtro de contagem (ver `descontando`). */
type ColunaDoFiltro = (coluna: AnySQLiteColumn) => SQL

const comIndice: ColunaDoFiltro = (coluna) => sql`${coluna}`
/** `+coluna`: o SQLite deixa de usar a coluna para escolher o índice (o valor não muda). */
const semIndice: ColunaDoFiltro = (coluna) => sql`+${coluna}`

/**
 * Roda uma contagem e desconta os CNPJs suprimidos: a mesma consulta, restrita a cada parte da
 * lista de suprimidos, dá quanto tirar. A lista é pequena; o banco da Receita não a conhece.
 *
 * No desconto, os filtros de `empresas` passam por `c` (`+coluna`): sem estatísticas, o SQLite
 * achava o índice de CNAE mais barato que dezenas de buscas pela chave e lia todas as empresas
 * da atividade a cada parte (~150 mil linhas, mais de 1 s), o que sobrecarregou o banco da
 * Receita. Assim ele vai pela chave do CNPJ e lê só os suprimidos.
 */
async function descontando<L>(
  suprimidos: string[],
  contar: (c: ColunaDoFiltro, extra?: SQL) => Promise<L[]>,
  chave: (linha: L) => string,
  somar: (total: L, tirar: L) => L,
): Promise<L[]> {
  const linhas = await contar(comIndice)
  if (suprimidos.length === 0 || linhas.length === 0) return linhas
  const porChave = new Map(linhas.map((linha) => [chave(linha), linha]))
  for (const parte of emPartes(suprimidos)) {
    for (const tirar of await contar(semIndice, inArray(empresas.cnpj, parte))) {
      const atual = porChave.get(chave(tirar))
      if (atual) porChave.set(chave(tirar), somar(atual, tirar))
    }
  }
  return [...porChave.values()]
}

const total = sql<number>`count(*)`

/** Empresas dos CNAEs abertas a partir de `desde`, no Brasil todo (todos os portes). */
export async function contarNoBrasil(
  receita: D1Database,
  cnaesPedidos: string[],
  desde: Instante,
  suprimidos: string[],
): Promise<number> {
  const [linha] = await descontando(
    suprimidos,
    (c, extra) =>
      daReceita(receita).selecionarCampos(
        { total },
        empresas,
        and(inArray(c(empresas.cnae), cnaesPedidos), gte(c(empresas.abertaEm), desde), extra),
      ),
    () => 'brasil',
    (a, b) => ({ total: Number(a.total) - Number(b.total) }),
  )
  return Math.max(0, Number(linha?.total ?? 0))
}

/** Empresas dos CNAEs abertas a partir de `desde` no município, com os portes (todos sem lista). */
export async function contarNoMunicipio(
  receita: D1Database,
  cnaesPedidos: string[],
  municipio: string,
  desde: Instante,
  portes: PorteDaReceita[] | null,
  suprimidos: string[],
): Promise<number> {
  const [linha] = await descontando(
    suprimidos,
    (c, extra) =>
      daReceita(receita).selecionarCampos(
        { total },
        empresas,
        and(
          eq(c(empresas.municipio), municipio),
          inArray(c(empresas.cnae), cnaesPedidos),
          gte(c(empresas.abertaEm), desde),
          portes ? inArray(c(empresas.porte), portes) : undefined,
          extra,
        ),
      ),
    () => 'municipio',
    (a, b) => ({ total: Number(a.total) - Number(b.total) }),
  )
  return Math.max(0, Number(linha?.total ?? 0))
}

export interface ContagemDaJanela {
  janelaDias: number
  total: number
  comCelular: number
}

/** Por janela de abertura, no município e com os portes: o total e quantas têm celular. */
export async function contarPorJanela(
  receita: D1Database,
  cnaesPedidos: string[],
  municipio: string,
  janelas: readonly number[],
  agora: Instante,
  portes: PorteDaReceita[] | null,
  suprimidos: string[],
): Promise<ContagemDaJanela[]> {
  const maior = Math.max(...janelas)
  const campos: Record<string, SQL<number>> = {}
  for (const janela of janelas) {
    const desde = inicioDaJanela(agora, janela)
    campos[`t${janela}`] =
      sql<number>`coalesce(sum(case when ${empresas.abertaEm} >= ${desde} then 1 else 0 end), 0)`
    campos[`c${janela}`] =
      sql<number>`coalesce(sum(case when ${empresas.abertaEm} >= ${desde} and ${empresas.temCelular} = 1 then 1 else 0 end), 0)`
  }
  const [linha] = await descontando(
    suprimidos,
    (c, extra) =>
      daReceita(receita).selecionarCampos(
        campos,
        empresas,
        and(
          eq(c(empresas.municipio), municipio),
          inArray(c(empresas.cnae), cnaesPedidos),
          gte(c(empresas.abertaEm), inicioDaJanela(agora, maior)),
          portes ? inArray(c(empresas.porte), portes) : undefined,
          extra,
        ),
      ) as Promise<Record<string, number>[]>,
    () => 'janelas',
    (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, Number(a[k]) - Number(b[k] ?? 0)])),
  )
  return janelas.map((janela) => ({
    janelaDias: janela,
    total: Math.max(0, Number(linha?.[`t${janela}`] ?? 0)),
    comCelular: Math.max(0, Number(linha?.[`c${janela}`] ?? 0)),
  }))
}

/**
 * As cidades da UF com mais empresas dos CNAEs abertas a partir de `desde`, com os portes, da que
 * tem mais para a que tem menos (R8.5). Usa o índice por CNAE e abertura.
 */
export async function cidadesComMaisEmpresas(
  receita: D1Database,
  cnaesPedidos: string[],
  uf: string,
  desde: Instante,
  portes: PorteDaReceita[] | null,
  suprimidos: string[],
  limite = 3,
): Promise<{ cidade: Municipio; total: number }[]> {
  // Lê mais que o limite: o desconto dos suprimidos pode trocar a ordem do fim da lista.
  const linhas = await descontando(
    suprimidos,
    (c, extra) =>
      daReceita(receita)
        .selecionarCampos(
          { ...MUNICIPIO, total },
          empresas,
          and(
            inArray(c(empresas.cnae), cnaesPedidos),
            gte(c(empresas.abertaEm), desde),
            eq(municipios.uf, uf),
            portes ? inArray(c(empresas.porte), portes) : undefined,
            extra,
          ),
        )
        .innerJoin(municipios, eq(municipios.codigo, empresas.municipio))
        .groupBy(municipios.codigo)
        .orderBy(desc(total))
        .limit(extra ? 1000 : limite + 10),
    (linha) => linha.codigo,
    (a, b) => ({ ...a, total: Number(a.total) - Number(b.total) }),
  )
  return linhas
    .map(({ total: n, ...cidade }) => ({ cidade, total: Number(n) }))
    .filter((linha) => linha.total > 0)
    .sort((a, b) => b.total - a.total || a.cidade.nome.localeCompare(b.cidade.nome))
    .slice(0, limite)
}
