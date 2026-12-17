// Rotas neutras de cidade (R6.3, R7.5): servem à busca do Google e à das empresas novas e não
// olham a chave `receita_ligada`. As rotas (`route.ts`) só ligam a sessão e o ambiente; os testes
// chamam estas funções direto. O CEP nunca é gravado nem vai para log.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import type {
  RespostaDaUltimaCidade,
  RespostaDasCidades,
  RespostaDoCep,
} from '@shared/contratos/receita'
import { buscarMunicipios, cidadeDaUltimaBusca, cidadeDoCep } from '@shared/receita/busca/cidades'

export interface ContextoDasCidades {
  d1: D1Database
  receita: D1Database
  contaId: IdConta
}

const SEM_CACHE = { 'Cache-Control': 'no-store' }

/** `GET /api/cidades?q=<texto>`: até 10 cidades cujo nome começa pelo texto. */
export async function listarCidades(
  requisicao: Request,
  { receita }: Pick<ContextoDasCidades, 'receita'>,
): Promise<Response> {
  const q = (new URL(requisicao.url).searchParams.get('q') ?? '').slice(0, 80)
  const resposta: RespostaDasCidades = { cidades: await buscarMunicipios(receita, q, 10) }
  return Response.json(resposta)
}

/** `GET /api/cidades/cep?cep=<8 dígitos>`: a cidade do CEP, ou `encontrado: false`. */
export async function traduzirCep(
  requisicao: Request,
  { receita }: Pick<ContextoDasCidades, 'receita'>,
  dependencias: { fetch?: typeof fetch } = {},
): Promise<Response> {
  const cep = new URL(requisicao.url).searchParams.get('cep') ?? ''
  const cidade = await cidadeDoCep({ receita, fetch: dependencias.fetch }, cep)
  const resposta: RespostaDoCep = cidade ? { encontrado: true, cidade } : { encontrado: false }
  return Response.json(resposta, { headers: SEM_CACHE })
}

/** `GET /api/cidades/ultima`: a cidade da última busca da conta, de qualquer fonte. */
export async function ultimaCidade({
  d1,
  receita,
  contaId,
}: ContextoDasCidades): Promise<Response> {
  const resposta: RespostaDaUltimaCidade = {
    cidade: await cidadeDaUltimaBusca({ d1, receita }, contaId),
  }
  return Response.json(resposta, { headers: SEM_CACHE })
}
