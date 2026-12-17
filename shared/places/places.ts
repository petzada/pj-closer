// Cliente da Places API (New) do Google: Text Search com `textQuery` "nicho em cidade", paginado.
//
// O preço da chamada depende dos campos pedidos (cabeçalho `X-Goog-FieldMask`): pedimos só o que a
// busca usa. Telefone, site e número de avaliações são campos do SKU "Text Search Enterprise"; o
// resto (inclusive o link do Maps) cabe nele. Nada além disso é pedido (ver
// `docs/prd.md`, seção 5). O endereço do site e o link do Maps são guardados no lead
// para a ficha da empresa (tema 8 das melhorias do feedback).
//
// Paginação: cada página traz até 20 lugares e é uma chamada cobrada. A busca pede até
// `PAGINAS_POR_BUSCA` páginas (até 60 lugares), seguindo o `nextPageToken`, e para antes quando o
// Google não devolve mais páginas.
import { PAGINAS_POR_BUSCA, type ClassificacaoDeSite } from '../contratos/busca'
import type { Retangulo } from '../contratos/reabastecimento'
import { classificarSite } from './site'

export const ENDERECO_DO_TEXT_SEARCH = 'https://places.googleapis.com/v1/places:searchText'

/** Lugares por página (é o teto da página da API). */
export const RESULTADOS_POR_PAGINA = 20

/** Máximo de lugares por busca: até 3 páginas de 20. */
export const RESULTADOS_POR_BUSCA = RESULTADOS_POR_PAGINA * PAGINAS_POR_BUSCA

/**
 * Campos pedidos à API. Cada um tem um motivo:
 * - `id`: identificador do lugar (guardado no lead);
 * - `displayName`: nome da empresa;
 * - `primaryTypeDisplayName`: categoria já em português;
 * - `businessStatus`: descarta empresa fechada;
 * - `internationalPhoneNumber`: telefone com DDI (filtro de celular e WhatsApp);
 * - `websiteUri`: classifica o site e vai para a ficha da empresa (`leads.site_url`);
 * - `googleMapsUri`: link do lugar no Google Maps, para o botão "Ver no Google Maps" da ficha;
 * - `userRatingCount`: volume de avaliações, sinal de prioridade;
 * - `rating`: nota média, mostrada na prévia do onboarding (mesmo SKU das avaliações);
 * - `nextPageToken`: próxima página, quando houver.
 */
export const CAMPOS_PEDIDOS = [
  'places.id',
  'places.displayName',
  'places.primaryTypeDisplayName',
  'places.businessStatus',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.userRatingCount',
  'places.rating',
  'places.googleMapsUri',
  'nextPageToken',
] as const

/**
 * Na busca presa a um bloco da cidade, também o endereço em partes: o retângulo pega pedaço das
 * cidades vizinhas (e do estado vizinho). Cabe no mesmo SKU, sem custo a mais.
 */
export const CAMPO_DO_ENDERECO = 'places.addressComponents'

/** Uma parte do endereço na Places API. */
export interface ParteDoEndereco {
  longText?: unknown
  shortText?: unknown
  types?: unknown
}

/** Município e sigla do estado do endereço; `null` no que o Google não informar. */
export function municipioEUf(partes: unknown): { municipio: string | null; uf: string | null } {
  const lista = Array.isArray(partes) ? (partes as (ParteDoEndereco | null)[]) : []
  const doTipo = (tipo: string) =>
    lista.find((p) => Array.isArray(p?.types) && (p.types as unknown[]).includes(tipo))
  const sigla = texto(doTipo('administrative_area_level_1')?.shortText)?.toUpperCase() ?? ''
  return {
    municipio: texto(doTipo('administrative_area_level_2')?.longText),
    uf: /^[A-Z]{2}$/.test(sigla) ? sigla : null,
  }
}

/** Lugar como a busca usa, já normalizado. */
export interface LugarEncontrado {
  lugarId: string
  nome: string
  categoria: string | null
  /** Telefone como o Google informa (`+55 11 98765-4321`), ou `null`. */
  telefone: string | null
  /** O Google informa algum site (próprio ou rede social). */
  temSite: boolean
  site: ClassificacaoDeSite
  avaliacoes: number
  /** Nota média (1 a 5), ou `null` sem avaliação. */
  nota: number | null
  /** Endereço do site como o Google informa (próprio ou rede social), ou `null`. */
  siteUrl: string | null
  /** Link do lugar no Google Maps (`googleMapsUri`), ou `null`. */
  mapsUrl: string | null
  /** Município e estado do endereço: só na busca presa a um bloco (`PedidoAoMaps.area`). */
  municipio?: string | null
  uf?: string | null
}

/** Resultado do Google Maps para uma busca. */
export interface LugaresDoMaps {
  /** Lugares abertos, sem repetição (o mesmo lugar em duas páginas conta uma vez). */
  lugares: LugarEncontrado[]
  /** Chamadas feitas ao Text Search (1 a `PAGINAS_POR_BUSCA`). É o que o Google cobra. */
  chamadas: number
  /** Uma página depois da primeira falhou: a busca seguiu com o que já tinha. */
  paginacaoInterrompida: boolean
}

export const CODIGOS_DE_ERRO_DO_MAPS = ['sem_chave', 'recusado', 'limite', 'indisponivel'] as const
export type CodigoDeErroDoMaps = (typeof CODIGOS_DE_ERRO_DO_MAPS)[number]

/** Falha ao consultar o Google Maps. A mensagem pode ir para a interface. */
export class ErroDoMaps extends Error {
  constructor(
    public readonly codigo: CodigoDeErroDoMaps,
    mensagem: string,
    public readonly status?: number,
  ) {
    super(mensagem)
    this.name = 'ErroDoMaps'
  }
}

interface LugarDaApi {
  id?: unknown
  displayName?: { text?: unknown } | null
  primaryTypeDisplayName?: { text?: unknown } | null
  businessStatus?: unknown
  internationalPhoneNumber?: unknown
  websiteUri?: unknown
  userRatingCount?: unknown
  rating?: unknown
  googleMapsUri?: unknown
  addressComponents?: unknown
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null
}

/** Tamanho máximo de URL guardada (site e Maps): protege o banco de um valor absurdo. */
const TAMANHO_MAXIMO_DA_URL = 500

/** URL `http(s)` válida e de tamanho razoável, ou `null`. Vai para a tela como link. */
export function urlSegura(valor: unknown): string | null {
  const bruto = texto(valor)
  if (!bruto || bruto.length > TAMANHO_MAXIMO_DA_URL) return null
  try {
    const url = new URL(bruto)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

/** Converte um lugar da resposta. Devolve `null` para lugar sem identificador ou fechado. */
export function normalizarLugar(lugar: LugarDaApi): LugarEncontrado | null {
  const lugarId = texto(lugar.id)
  if (!lugarId) return null
  const situacao = texto(lugar.businessStatus)
  if (situacao && situacao !== 'OPERATIONAL') return null
  const avaliacoes = typeof lugar.userRatingCount === 'number' ? lugar.userRatingCount : 0
  return {
    lugarId,
    nome: texto(lugar.displayName?.text) ?? 'Sem nome',
    categoria: texto(lugar.primaryTypeDisplayName?.text),
    telefone: texto(lugar.internationalPhoneNumber),
    temSite: texto(lugar.websiteUri) !== null,
    site: classificarSite(texto(lugar.websiteUri)),
    avaliacoes: Math.max(0, Math.floor(avaliacoes)),
    nota: typeof lugar.rating === 'number' && lugar.rating > 0 ? lugar.rating : null,
    siteUrl: urlSegura(lugar.websiteUri),
    mapsUrl: urlSegura(lugar.googleMapsUri),
    ...(lugar.addressComponents ? municipioEUf(lugar.addressComponents) : {}),
  }
}

export interface OpcoesDoMaps {
  /** `GOOGLE_MAPS_API_KEY`. Vazio em produção enquanto a busca não estiver ligada. */
  chave: string | undefined
  /** Injetável nos testes. Padrão: o `fetch` global. */
  fetch?: typeof fetch
  /** Tempo máximo da chamada. Padrão: 10 segundos. */
  tempoMaximoMs?: number
  /** Máximo de páginas (chamadas cobradas). Padrão e teto: `PAGINAS_POR_BUSCA`. */
  paginas?: number
  /**
   * Conferido depois de cada página com os lugares até ali: `true` para de paginar (a prévia do
   * onboarding para quando já tem empresas suficientes, para não pagar páginas à toa).
   */
  parar?: (lugares: LugarEncontrado[]) => boolean | Promise<boolean>
}

export function erroDaResposta(status: number, mensagemDoGoogle: string | null): ErroDoMaps {
  if (status === 429) {
    return new ErroDoMaps(
      'limite',
      'O Google Maps limitou as buscas. Tente de novo em instantes.',
      status,
    )
  }
  if (status === 400 || status === 401 || status === 403) {
    return new ErroDoMaps(
      'recusado',
      `O Google Maps recusou a busca${mensagemDoGoogle ? `: ${mensagemDoGoogle}` : '.'}`,
      status,
    )
  }
  return new ErroDoMaps(
    'indisponivel',
    'O Google Maps não respondeu. Tente de novo em instantes.',
    status,
  )
}

interface PaginaDoMaps {
  lugares: LugarEncontrado[]
  proxima: string | null
}

/**
 * Pedido ao Text Search. Com `area` (reabastecimento automático, #675), a busca fica presa ao
 * retângulo (`locationRestriction`). O texto leva a cidade do mesmo jeito: o retângulo pega parte das
 * cidades ao lado, e sem o nome dela as vizinhas grandes tomam os resultados.
 */
export interface PedidoAoMaps {
  nicho: string
  cidade: string
  area?: Retangulo
}

function corpoDoPedido(pedido: PedidoAoMaps) {
  const textQuery = `${pedido.nicho.trim()} em ${pedido.cidade.trim()}`
  if (!pedido.area) return { textQuery }
  const { baixo, alto } = pedido.area
  return {
    textQuery,
    locationRestriction: {
      rectangle: {
        low: { latitude: baixo.latitude, longitude: baixo.longitude },
        high: { latitude: alto.latitude, longitude: alto.longitude },
      },
    },
  }
}

async function buscarPagina(
  pedido: PedidoAoMaps,
  opcoes: OpcoesDoMaps & { chave: string },
  pageToken: string | null,
): Promise<PaginaDoMaps> {
  const buscar = opcoes.fetch ?? fetch
  let resposta: Response
  try {
    resposta = await buscar(ENDERECO_DO_TEXT_SEARCH, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': opcoes.chave,
        'X-Goog-FieldMask': [...CAMPOS_PEDIDOS, ...(pedido.area ? [CAMPO_DO_ENDERECO] : [])].join(
          ',',
        ),
      },
      // Com `pageToken`, os demais parâmetros precisam ser iguais aos da primeira página.
      body: JSON.stringify({
        ...corpoDoPedido(pedido),
        pageSize: RESULTADOS_POR_PAGINA,
        languageCode: 'pt-BR',
        regionCode: 'BR',
        ...(pageToken ? { pageToken } : {}),
      }),
      signal: AbortSignal.timeout(opcoes.tempoMaximoMs ?? 10_000),
    })
  } catch {
    throw new ErroDoMaps('indisponivel', 'O Google Maps não respondeu. Tente de novo em instantes.')
  }

  if (!resposta.ok) {
    let mensagem: string | null = null
    try {
      const corpo = (await resposta.json()) as { error?: { message?: unknown } }
      mensagem = texto(corpo.error?.message)
    } catch {
      // corpo sem JSON: fica a mensagem padrão
    }
    throw erroDaResposta(resposta.status, mensagem)
  }

  const corpo = (await resposta.json().catch(() => ({}))) as {
    places?: unknown
    nextPageToken?: unknown
  }
  const lugares = Array.isArray(corpo.places) ? (corpo.places as LugarDaApi[]) : []
  return {
    lugares: lugares
      .map(normalizarLugar)
      .filter((lugar): lugar is LugarEncontrado => lugar !== null)
      .slice(0, RESULTADOS_POR_PAGINA),
    proxima: texto(corpo.nextPageToken),
  }
}

/**
 * Busca no Text Search até `PAGINAS_POR_BUSCA` páginas e devolve os lugares abertos, sem repetir
 * lugar. A falha da primeira página é lançada (`ErroDoMaps`); a de uma página seguinte encerra a
 * paginação com o que já veio, porque as páginas anteriores já foram cobradas.
 */
export async function buscarNoMaps(
  pedido: PedidoAoMaps,
  opcoes: OpcoesDoMaps,
): Promise<LugaresDoMaps> {
  const chave = opcoes.chave
  if (!chave) {
    throw new ErroDoMaps(
      'sem_chave',
      'A busca no Google Maps não está configurada (falta GOOGLE_MAPS_API_KEY).',
    )
  }

  const porId = new Map<string, LugarEncontrado>()
  let chamadas = 0
  let paginacaoInterrompida = false
  let token: string | null = null
  const paginas = Math.max(1, Math.min(opcoes.paginas ?? PAGINAS_POR_BUSCA, PAGINAS_POR_BUSCA))
  do {
    let pagina: PaginaDoMaps
    try {
      pagina = await buscarPagina(pedido, { ...opcoes, chave }, token)
    } catch (erro) {
      if (chamadas === 0) throw erro
      paginacaoInterrompida = true
      break
    }
    chamadas += 1
    for (const lugar of pagina.lugares)
      if (!porId.has(lugar.lugarId)) porId.set(lugar.lugarId, lugar)
    token = pagina.proxima
    if (token && opcoes.parar && (await opcoes.parar([...porId.values()]))) break
  } while (token && chamadas < paginas)

  return { lugares: [...porId.values()], chamadas, paginacaoInterrompida }
}
