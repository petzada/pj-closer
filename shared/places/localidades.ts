// Onde fica a cidade e quais são as vizinhas, pela Places API (New) do Google, para o
// reabastecimento automático da fila (#675). O repositório não tem base de municípios com
// coordenadas (a da Receita só tem nome e UF), então a proximidade vem do próprio Google, com a
// mesma chave da busca e sem dependência nova:
//
// - `localizarCidade`: um Text Search pelo nome da cidade, com os campos de lugar (SKU "Text Search
//   Pro"): centro, retângulo e a sigla do estado.
// - `cidadesVizinhas`: um Nearby Search de localidades (`locality`) num círculo em volta do centro,
//   da mais próxima para a mais distante (SKU "Nearby Search Pro").
//
// Uma chamada de cada por campanha, guardadas no plano. Não contam na cota da pessoa (não são busca
// de empresas); o custo entra no custo variável da conta (`registrarUso`) por quem chama.
import type { Coordenada, Retangulo } from '../contratos/reabastecimento'
import { ENDERECO_DO_TEXT_SEARCH, erroDaResposta, ErroDoMaps, municipioEUf } from './places'

export const ENDERECO_DO_NEARBY_SEARCH = 'https://places.googleapis.com/v1/places:searchNearby'

export const CAMPOS_DA_CIDADE = [
  'places.displayName',
  'places.types',
  'places.location',
  'places.viewport',
  'places.addressComponents',
] as const

export const CAMPOS_DAS_VIZINHAS = [
  'places.displayName',
  'places.types',
  'places.addressComponents',
] as const

/** Tipos do Google que contam como cidade. */
const TIPOS_DE_CIDADE = ['locality', 'administrative_area_level_2']

export interface CidadeNoMapa {
  centro: Coordenada
  retangulo: Retangulo
  /** Sigla do estado ("SP"). */
  uf: string
  /** Nome do município como o Google escreve. */
  municipio: string
}

/** Texto sem acento e em minúsculas, para comparar nomes de cidade. */
export function semAcento(nome: string): string {
  return nome.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
}

interface OpcoesDaLocalidade {
  chave: string | undefined
  fetch?: typeof fetch
  tempoMaximoMs?: number
}

interface LugarDaApi {
  displayName?: { text?: unknown } | null
  types?: unknown
  location?: { latitude?: unknown; longitude?: unknown } | null
  viewport?: {
    low?: { latitude?: unknown; longitude?: unknown } | null
    high?: { latitude?: unknown; longitude?: unknown } | null
  } | null
  addressComponents?: unknown
}

function coordenada(
  valor: { latitude?: unknown; longitude?: unknown } | null | undefined,
): Coordenada | null {
  const latitude = valor?.latitude
  const longitude = valor?.longitude
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return null
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return { latitude, longitude }
}

function ehCidade(lugar: LugarDaApi): boolean {
  return Array.isArray(lugar.types) && lugar.types.some((t) => TIPOS_DE_CIDADE.includes(t))
}

async function chamar(
  endereco: string,
  campos: readonly string[],
  corpo: unknown,
  opcoes: OpcoesDaLocalidade,
): Promise<LugarDaApi[]> {
  if (!opcoes.chave) {
    throw new ErroDoMaps(
      'sem_chave',
      'A busca no Google Maps não está configurada (falta GOOGLE_MAPS_API_KEY).',
    )
  }
  let resposta: Response
  try {
    resposta = await (opcoes.fetch ?? fetch)(endereco, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': opcoes.chave,
        'X-Goog-FieldMask': campos.join(','),
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(opcoes.tempoMaximoMs ?? 10_000),
    })
  } catch {
    throw new ErroDoMaps('indisponivel', 'O Google Maps não respondeu. Tente de novo em instantes.')
  }
  if (!resposta.ok) {
    let mensagem: string | null = null
    try {
      const erro = (await resposta.json()) as { error?: { message?: unknown } }
      mensagem = typeof erro.error?.message === 'string' ? erro.error.message : null
    } catch {
      // corpo sem JSON: fica a mensagem padrão
    }
    throw erroDaResposta(resposta.status, mensagem)
  }
  const dados = (await resposta.json().catch(() => ({}))) as { places?: unknown }
  return Array.isArray(dados.places) ? (dados.places as LugarDaApi[]) : []
}

/**
 * Acha a cidade no mapa pelo nome como a campanha guarda ("Campinas") e a sigla do estado: há muitas
 * cidades de mesmo nome em estados diferentes, e a campanha não guarda a UF. Devolve `null` se o
 * Google não devolver uma cidade desse estado com centro e retângulo. Lança `ErroDoMaps` se a chamada
 * falhar.
 */
export async function localizarCidade(
  cidade: string,
  uf: string,
  opcoes: OpcoesDaLocalidade,
): Promise<CidadeNoMapa | null> {
  const nome = cidade.trim()
  if (!nome) return null
  const lugares = await chamar(
    ENDERECO_DO_TEXT_SEARCH,
    CAMPOS_DA_CIDADE,
    { textQuery: `${nome}, ${uf}`, pageSize: 5, languageCode: 'pt-BR', regionCode: 'BR' },
    opcoes,
  )
  for (const lugar of lugares) {
    if (!ehCidade(lugar)) continue
    const centro = coordenada(lugar.location)
    const baixo = coordenada(lugar.viewport?.low)
    const alto = coordenada(lugar.viewport?.high)
    if (!centro || !baixo || !alto) continue
    const endereco = municipioEUf(lugar.addressComponents)
    if (endereco.uf !== uf) continue
    return { centro, retangulo: { baixo, alto }, uf, municipio: endereco.municipio ?? nome }
  }
  return null
}

/**
 * Municípios em volta do centro, da mais próxima para a mais distante (até 20 lugares, o teto da
 * API), no raio pedido e no mesmo estado: o círculo passa da divisa, e a cidade de outro estado não
 * pode ser buscada com a UF desta. Lança `ErroDoMaps` se a chamada falhar.
 */
export async function cidadesVizinhas(
  centro: Coordenada,
  raioEmMetros: number,
  uf: string,
  opcoes: OpcoesDaLocalidade,
): Promise<string[]> {
  const lugares = await chamar(
    ENDERECO_DO_NEARBY_SEARCH,
    CAMPOS_DAS_VIZINHAS,
    {
      includedTypes: ['locality'],
      maxResultCount: 20,
      rankPreference: 'DISTANCE',
      languageCode: 'pt-BR',
      regionCode: 'BR',
      locationRestriction: { circle: { center: centro, radius: raioEmMetros } },
    },
    opcoes,
  )
  return lugares
    .filter(ehCidade)
    .flatMap((lugar) => {
      const endereco = municipioEUf(lugar.addressComponents)
      if (endereco.uf !== uf) return []
      // A localidade pode ser um distrito: vale o município dele.
      return [endereco.municipio ?? String(lugar.displayName?.text ?? '')]
    })
    .map((nome) => nome.trim())
    .filter(Boolean)
}
