// Filtros da base de empresas (RF9): validam o ICP do agente (`IcpDoAgente`, M0.4) e o traduzem
// no que a base da Receita e o Google Maps sabem responder. Regras puras, sem banco.
//
// A base da Receita é a do Garimpo (D17.2), só leitura, e a carga mensal fica do lado dele. O
// recorte de hoje tem empresas ativas, matrizes, abertas nos últimos 12 meses, sem capital social
// nem opção pelo Simples (só a marca de MEI, que é um porte). Por isso:
// - CNAE, região (UF, município, raio), porte e idade entram na consulta;
// - matriz/filial: a base só tem matrizes; "só filiais" não acha nenhuma;
// - capital e Simples ainda não dão para filtrar;
// - idade além dos 12 meses do recorte não tem empresa na base.
//   Esses saem em `naoAplicados`, para a tela explicar a lista curta ou vazia, até a carga trazer
//   as colunas e o recorte maior;
// - site, nota e avaliações são do Maps e valem depois da ficha lida (`passaNosFiltrosDoMaps`).
import {
  MATRIZ_OU_FILIAL_NO_ICP,
  SIMPLES_NO_ICP,
  SITE_NO_ICP,
  type IcpDoAgente,
  type RegiaoDoIcp,
} from '../contratos/agentes'
import type { PorteDaReceita } from '../contratos/receita'
import type { Instante } from '../contratos/tempo'
import { cnaesValidos, municipioValido, portesValidos } from '../receita/busca/comum'

/** As 27 UFs, na ordem alfabética das siglas. */
export const UFS = [
  'AC',
  'AL',
  'AM',
  'AP',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MG',
  'MS',
  'MT',
  'PA',
  'PB',
  'PE',
  'PI',
  'PR',
  'RJ',
  'RN',
  'RO',
  'RR',
  'RS',
  'SC',
  'SE',
  'SP',
  'TO',
] as const

/**
 * Municípios escolhidos um a um no ICP. Junto com as UFs, os CNAEs, os portes e o raio, a consulta
 * fica abaixo dos 100 parâmetros que o D1 aceita.
 */
export const MAXIMO_DE_MUNICIPIOS_NO_ICP = 30
/** Raio em volta de um município, em km. A busca das vizinhas (Google) devolve até 20 cidades. */
export const RAIO_MINIMO_KM = 1
export const RAIO_MAXIMO_KM = 100
/** Idade da empresa, em meses (50 anos). */
export const IDADE_MAXIMA_MESES = 600
/** Capital social, em centavos (R$ 1 trilhão): só para barrar valor sem sentido. */
export const CAPITAL_MAXIMO_CENTAVOS = 100_000_000_000_000
export const AVALIACOES_MAXIMAS = 1_000_000

/** Portes do ICP novo: o MEI fica fora por padrão (RF9). */
export const PORTES_PADRAO_DO_ICP: PorteDaReceita[] = ['micro', 'pequena', 'demais']

/** ICP sem nenhum filtro além dos CNAEs: Brasil todo, sem MEI. */
export function icpPadrao(cnaes: string[]): IcpDoAgente {
  return {
    versao: 1,
    cnaes,
    regiao: { ufs: [], municipios: [], raio: null },
    portes: [...PORTES_PADRAO_DO_ICP],
    idadeMinimaMeses: null,
    idadeMaximaMeses: null,
    capitalMinimoCentavos: null,
    capitalMaximoCentavos: null,
    simples: 'qualquer',
    matrizOuFilial: 'qualquer',
    site: 'qualquer',
    notaMinimaNoMaps: null,
    avaliacoesMinimasNoMaps: null,
  }
}

// ---------------------------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------------------------

/** Inteiro entre `minimo` e `maximo`, `null` (sem limite) ou `undefined` (inválido). */
function limiteInteiro(bruto: unknown, minimo: number, maximo: number): number | null | undefined {
  if (bruto === null || bruto === undefined) return null
  if (typeof bruto !== 'number' || !Number.isInteger(bruto)) return undefined
  return bruto >= minimo && bruto <= maximo ? bruto : undefined
}

/** Par de limites (mínimo e máximo) válido, com o mínimo até o máximo. `null` se não serve. */
function faixa(
  minimoBruto: unknown,
  maximoBruto: unknown,
  teto: number,
): [number | null, number | null] | null {
  const minimo = limiteInteiro(minimoBruto, 0, teto)
  const maximo = limiteInteiro(maximoBruto, 0, teto)
  if (minimo === undefined || maximo === undefined) return null
  if (minimo !== null && maximo !== null && minimo > maximo) return null
  return [minimo, maximo]
}

function opcao<T extends string>(bruto: unknown, opcoes: readonly T[]): T | null {
  return (opcoes as readonly unknown[]).includes(bruto) ? (bruto as T) : null
}

/** A região limpa (UFs na ordem da lista, municípios sem repetir), ou `null`. */
export function regiaoValida(bruto: unknown): RegiaoDoIcp | null {
  if (!bruto || typeof bruto !== 'object') return null
  const dados = bruto as Record<string, unknown>
  if (!Array.isArray(dados.ufs) || !Array.isArray(dados.municipios)) return null
  if (!dados.ufs.every((uf) => (UFS as readonly unknown[]).includes(uf))) return null
  const ufs = UFS.filter((uf) => (dados.ufs as unknown[]).includes(uf))
  const municipios = [...new Set(dados.municipios)]
  if (municipios.length > MAXIMO_DE_MUNICIPIOS_NO_ICP) return null
  if (!municipios.every((codigo) => municipioValido(codigo) !== null)) return null

  let raio: RegiaoDoIcp['raio'] = null
  if (dados.raio !== null && dados.raio !== undefined) {
    if (typeof dados.raio !== 'object') return null
    const { municipio, km } = dados.raio as Record<string, unknown>
    const centro = municipioValido(municipio)
    const distancia = limiteInteiro(km, RAIO_MINIMO_KM, RAIO_MAXIMO_KM)
    if (!centro || distancia === null || distancia === undefined) return null
    raio = { municipio: centro, km: distancia }
  }
  return { ufs, municipios: municipios as string[], raio }
}

/**
 * O ICP validado e normalizado, ou `null`. Exige ao menos um CNAE e um porte (a tela não aceita
 * lista vazia); região vazia vale como Brasil todo. Nota de 1 a 5, com até uma casa decimal.
 */
export function icpValido(bruto: unknown): IcpDoAgente | null {
  if (!bruto || typeof bruto !== 'object') return null
  const dados = bruto as Record<string, unknown>
  if (dados.versao !== 1) return null
  const cnaes = cnaesValidos(dados.cnaes)
  const regiao = regiaoValida(dados.regiao)
  const portes = portesValidos(dados.portes)
  const idade = faixa(dados.idadeMinimaMeses, dados.idadeMaximaMeses, IDADE_MAXIMA_MESES)
  const capital = faixa(
    dados.capitalMinimoCentavos,
    dados.capitalMaximoCentavos,
    CAPITAL_MAXIMO_CENTAVOS,
  )
  const simples = opcao(dados.simples, SIMPLES_NO_ICP)
  const matrizOuFilial = opcao(dados.matrizOuFilial, MATRIZ_OU_FILIAL_NO_ICP)
  const site = opcao(dados.site, SITE_NO_ICP)
  const avaliacoes = limiteInteiro(dados.avaliacoesMinimasNoMaps, 0, AVALIACOES_MAXIMAS)
  const nota = dados.notaMinimaNoMaps ?? null
  const notaValida =
    nota === null ||
    (typeof nota === 'number' && nota >= 1 && nota <= 5 && Number.isInteger(nota * 10))
  if (!cnaes || !regiao || !portes || !idade || !capital) return null
  if (!simples || !matrizOuFilial || !site || avaliacoes === undefined || !notaValida) return null
  return {
    versao: 1,
    cnaes,
    regiao,
    portes,
    idadeMinimaMeses: idade[0],
    idadeMaximaMeses: idade[1],
    capitalMinimoCentavos: capital[0],
    capitalMaximoCentavos: capital[1],
    simples,
    matrizOuFilial,
    site,
    notaMinimaNoMaps: nota as number | null,
    avaliacoesMinimasNoMaps: avaliacoes,
  }
}

// ---------------------------------------------------------------------------------------------
// Tradução para a base da Receita
// ---------------------------------------------------------------------------------------------

/**
 * Filtro do ICP que a base da Receita de hoje não sabe responder (a tela avisa):
 * - `capital` e `simples`: a base não tem as colunas; o filtro é ignorado;
 * - `filial`: a base só tem matrizes; a consulta não acha nenhuma;
 * - `idade_fora_do_recorte`: a idade pedida passa dos 12 meses do recorte; a base só traz a parte
 *   que cabe nele (com idade mínima de 12 meses ou mais, nenhuma).
 */
export const FILTROS_NAO_APLICADOS = [
  'capital',
  'simples',
  'filial',
  'idade_fora_do_recorte',
] as const
export type FiltroNaoAplicado = (typeof FILTROS_NAO_APLICADOS)[number]

/** O que a consulta à base da Receita usa (`shared/db/repos/base/empresas-do-icp.ts`). */
export interface CriteriosDaBase {
  cnaes: string[]
  portes: PorteDaReceita[]
  /** UFs inteiras. Com `municipios`, vale a união. As duas vazias: Brasil todo. */
  ufs: string[]
  /** Municípios escolhidos, o centro do raio e as vizinhas dele, sem repetir. */
  municipios: string[]
  /** Abriu a partir daqui (idade máxima). `null`: sem limite. */
  abertaDesde: Instante | null
  /** Abriu até aqui (idade mínima). `null`: sem limite. */
  abertaAte: Instante | null
  /** Pediu só filiais: a base só tem matrizes, a consulta não acha nenhuma. */
  soFiliais: boolean
}

/** Meses do recorte da base da Receita (empresas abertas no último ano). */
export const MESES_DO_RECORTE = 12

/**
 * O instante `meses` meses antes de `agora`, no calendário (UTC). O dia que não existe no mês de
 * destino vira o último dele (31/03 menos 1 mês é 28/02 ou 29/02, não 03/03).
 */
export function mesesAntes(agora: Instante, meses: number): Instante {
  const data = new Date(agora)
  const dia = data.getUTCDate()
  data.setUTCDate(1)
  data.setUTCMonth(data.getUTCMonth() - meses)
  const ultimoDia = new Date(
    Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 1, 0),
  ).getUTCDate()
  data.setUTCDate(Math.min(dia, ultimoDia))
  return data.getTime()
}

/**
 * Traduz o ICP (já validado) nos critérios da base. `municipiosDoRaio` são as vizinhas do centro
 * do raio, já resolvidas (`municipiosNoRaio` em `./regiao`); o centro sempre entra.
 */
export function criteriosDaBase(
  icp: IcpDoAgente,
  agora: Instante,
  municipiosDoRaio: string[] = [],
): { criterios: CriteriosDaBase; naoAplicados: FiltroNaoAplicado[] } {
  const { regiao } = icp
  const municipios = [
    ...new Set([
      ...regiao.municipios,
      ...(regiao.raio ? [regiao.raio.municipio, ...municipiosDoRaio] : []),
    ]),
  ]
  const naoAplicados: FiltroNaoAplicado[] = []
  if (icp.capitalMinimoCentavos !== null || icp.capitalMaximoCentavos !== null) {
    naoAplicados.push('capital')
  }
  if (icp.simples !== 'qualquer') naoAplicados.push('simples')
  if (icp.matrizOuFilial === 'filial') naoAplicados.push('filial')
  if (
    (icp.idadeMinimaMeses ?? 0) >= MESES_DO_RECORTE ||
    (icp.idadeMaximaMeses ?? 0) > MESES_DO_RECORTE
  ) {
    naoAplicados.push('idade_fora_do_recorte')
  }
  return {
    criterios: {
      cnaes: icp.cnaes,
      portes: icp.portes,
      ufs: regiao.ufs,
      municipios,
      abertaDesde: icp.idadeMaximaMeses === null ? null : mesesAntes(agora, icp.idadeMaximaMeses),
      abertaAte: icp.idadeMinimaMeses === null ? null : mesesAntes(agora, icp.idadeMinimaMeses),
      soFiliais: icp.matrizOuFilial === 'filial',
    },
    naoAplicados,
  }
}

/** Os dados de uma empresa da base que os critérios olham. `uf`: a do município. */
export interface EmpresaNosCriterios {
  cnae: string
  porte: PorteDaReceita
  municipio: string
  uf: string | null
  abertaEm: Instante
}

/** A mesma regra da consulta, em memória (para conferir listas curtas, como as suprimidas). */
export function atendeAosCriterios(criterios: CriteriosDaBase, empresa: EmpresaNosCriterios) {
  if (criterios.soFiliais) return false
  if (!criterios.cnaes.includes(empresa.cnae)) return false
  if (!criterios.portes.includes(empresa.porte)) return false
  if (criterios.abertaDesde !== null && empresa.abertaEm < criterios.abertaDesde) return false
  if (criterios.abertaAte !== null && empresa.abertaEm > criterios.abertaAte) return false
  const temRegiao = criterios.ufs.length > 0 || criterios.municipios.length > 0
  if (!temRegiao) return true
  return (
    criterios.municipios.includes(empresa.municipio) ||
    (empresa.uf !== null && criterios.ufs.includes(empresa.uf))
  )
}

// ---------------------------------------------------------------------------------------------
// Filtros do Google Maps
// ---------------------------------------------------------------------------------------------

/** O que a ficha do Maps (ou a leitura do site) diz da empresa. `null`: não se sabe. */
export interface DadosDoMaps {
  temSite: boolean | null
  nota: number | null
  avaliacoes: number | null
}

/**
 * A empresa passa nos filtros de site, nota e avaliações. Sem a ficha (`null`) ou sem o dado, só
 * passa o filtro que não pede nada: quem exige nota mínima não aborda empresa sem nota.
 */
export function passaNosFiltrosDoMaps(icp: IcpDoAgente, dados: DadosDoMaps | null): boolean {
  const temSite = dados?.temSite ?? null
  if (icp.site === 'com_site' && temSite !== true) return false
  if (icp.site === 'sem_site' && temSite !== false) return false
  if (icp.notaMinimaNoMaps !== null) {
    const nota = dados?.nota ?? null
    if (nota === null || nota < icp.notaMinimaNoMaps) return false
  }
  if (icp.avaliacoesMinimasNoMaps !== null) {
    const avaliacoes = dados?.avaliacoes ?? null
    if (avaliacoes === null || avaliacoes < icp.avaliacoesMinimasNoMaps) return false
  }
  return true
}

/** O ICP pede algum dado do Maps (e a empresa precisa da ficha antes de entrar na fila). */
export function pedeDadosDoMaps(icp: IcpDoAgente): boolean {
  return (
    icp.site !== 'qualquer' || icp.notaMinimaNoMaps !== null || icp.avaliacoesMinimasNoMaps !== null
  )
}
