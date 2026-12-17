// Cidade das duas buscas (R6.3, R7.5): autocompletar pela tabela `municipios`, CEP traduzido em
// cidade e a cidade da última busca da conta. Não dependem da chave `receita_ligada`.
//
// O CEP é o endereço do assinante: nunca é gravado nem vai para log (R6.3c, R6.3d). A tradução
// tenta a BrasilAPI e depois o ViaCEP, com tempo limite curto; o resultado só vale se casar com um
// município da tabela (nome sem acento e UF).
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../contratos/conta'
import type { Municipio } from '../../contratos/receita'
import { municipioPorCodigo, municipioPorNomeEUf } from '../../db/repos/receita/base'
import { municipioDaUltimaBusca } from '../../db/repos/receita/buscas'

export { buscarMunicipios } from '../../db/repos/receita/base'

/** Tempo limite de cada serviço de CEP. */
export const TEMPO_LIMITE_DO_CEP_MS = 2_500

interface CidadeDoServico {
  nome: string
  uf: string
}

type Servico = (cep: string, fetcher: typeof fetch) => Promise<CidadeDoServico | null>

async function lerJson(
  url: string,
  fetcher: typeof fetch,
): Promise<Record<string, unknown> | null> {
  const resposta = await fetcher(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TEMPO_LIMITE_DO_CEP_MS),
  })
  if (!resposta.ok) return null
  const corpo = (await resposta.json()) as unknown
  return corpo && typeof corpo === 'object' ? (corpo as Record<string, unknown>) : null
}

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null
}

const brasilApi: Servico = async (cep, fetcher) => {
  const corpo = await lerJson(`https://brasilapi.com.br/api/cep/v1/${cep}`, fetcher)
  const nome = texto(corpo?.city)
  const uf = texto(corpo?.state)
  return nome && uf ? { nome, uf } : null
}

const viaCep: Servico = async (cep, fetcher) => {
  const corpo = await lerJson(`https://viacep.com.br/ws/${cep}/json/`, fetcher)
  if (!corpo || corpo.erro === true || corpo.erro === 'true') return null
  const nome = texto(corpo.localidade)
  const uf = texto(corpo.uf)
  return nome && uf ? { nome, uf } : null
}

const SERVICOS: [string, Servico][] = [
  ['brasilapi', brasilApi],
  ['viacep', viaCep],
]

/** O CEP (8 dígitos, com ou sem traço) vira município da tabela, ou `null`. */
export async function cidadeDoCep(
  dependencias: { receita: D1Database; fetch?: typeof fetch },
  cepBruto: string,
): Promise<Municipio | null> {
  const cep = (cepBruto ?? '').replace(/\D/g, '')
  if (cep.length !== 8) return null
  const fetcher = dependencias.fetch ?? fetch
  for (const [nome, servico] of SERVICOS) {
    let achada: CidadeDoServico | null = null
    try {
      achada = await servico(cep, fetcher)
    } catch (erro) {
      // Sem o CEP no log: é o endereço do assinante.
      console.warn('cidades: serviço de CEP fora', {
        evento: 'cep_servico_falhou',
        servico: nome,
        erro: (erro instanceof Error ? erro.name : 'erro').slice(0, 60),
      })
    }
    if (!achada) continue
    const municipio = await municipioPorNomeEUf(dependencias.receita, achada.nome, achada.uf)
    if (municipio) return municipio
  }
  return null
}

/** A cidade da última busca da conta, de qualquer fonte (R6.3d), ou `null`. */
export async function cidadeDaUltimaBusca(
  dependencias: { d1: D1Database; receita: D1Database },
  contaId: IdConta,
): Promise<Municipio | null> {
  const codigo = await municipioDaUltimaBusca(dependencias.d1, contaId)
  return codigo ? municipioPorCodigo(dependencias.receita, codigo) : null
}
