// Consulta da situação do CNPJ na Receita (RF1, E1.1): só empresa ativa abre conta. Primeiro o
// banco da Receita (binding `RECEITA`), que só tem o recorte da busca (matrizes ativas abertas há
// até 12 meses); fora dele, os serviços públicos e gratuitos com os dados abertos do CNPJ (BrasilAPI
// e, se ela falhar, Minha Receita), com tempo limite curto. Nenhum fornecedor pago.
import type { D1Database } from '@cloudflare/workers-types'
import { empresaNaReceita } from '../db/repos/conta/cnpj'
import type { Cnpj } from './cnpj'

/** Tempo limite de cada serviço público. */
export const TEMPO_LIMITE_DA_CONSULTA_MS = 4_000

/** A empresa do CNPJ, para a pessoa conferir (onboarding, quadro 01). */
export interface EmpresaDoCnpj {
  razaoSocial: string
  municipio: string | null
  uf: string | null
}

/**
 * - `ativa`: a Receita diz que a empresa está ativa;
 * - `inativa`: existe, mas não está ativa (baixada, suspensa, inapta, nula);
 * - `nao_encontrado`: nenhum serviço conhece o CNPJ;
 * - `indisponivel`: nenhum serviço respondeu (o cadastro aceita pelos dígitos e confere depois).
 */
export type ConsultaDoCnpj =
  | { situacao: 'ativa'; empresa: EmpresaDoCnpj }
  | { situacao: 'inativa' | 'nao_encontrado' | 'indisponivel' }

export interface DependenciasDaConsulta {
  /** Banco da Receita, só leitura. Ausente: vai direto aos serviços públicos. */
  receita?: D1Database
  /** Injetável nos testes (nunca a API de verdade). Padrão: o `fetch` global. */
  fetch?: typeof fetch
}

type Resposta = ConsultaDoCnpj | 'falhou'

function texto(valor: unknown): string | null {
  return typeof valor === 'string' && valor.trim() ? valor.trim() : null
}

/**
 * Lê a resposta dos dados abertos do CNPJ (a BrasilAPI e a Minha Receita usam os mesmos campos):
 * `descricao_situacao_cadastral` (`ATIVA`) ou o código `situacao_cadastral` (2 = ativa).
 */
function lerDadosAbertos(corpo: Record<string, unknown>): Resposta {
  const razaoSocial = texto(corpo.razao_social)
  if (!razaoSocial) return 'falhou'
  const descricao = texto(corpo.descricao_situacao_cadastral)?.toUpperCase() ?? null
  const codigo = Number(corpo.situacao_cadastral)
  const ativa = descricao ? descricao === 'ATIVA' : codigo === 2
  if (!ativa) return { situacao: 'inativa' }
  return {
    situacao: 'ativa',
    empresa: {
      razaoSocial,
      municipio: texto(corpo.municipio),
      uf: texto(corpo.uf),
    },
  }
}

async function consultarServico(url: string, fetcher: typeof fetch): Promise<Resposta> {
  const resposta = await fetcher(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TEMPO_LIMITE_DA_CONSULTA_MS),
  })
  if (resposta.status === 404) return { situacao: 'nao_encontrado' }
  if (!resposta.ok) return 'falhou'
  const corpo = (await resposta.json()) as unknown
  if (!corpo || typeof corpo !== 'object') return 'falhou'
  return lerDadosAbertos(corpo as Record<string, unknown>)
}

const SERVICOS: [string, (cnpj: Cnpj) => string][] = [
  ['brasilapi', (cnpj) => `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`],
  ['minhareceita', (cnpj) => `https://minhareceita.org/${cnpj}`],
]

/** A situação do CNPJ (já conferido por `lerCnpj`) na Receita. */
export async function consultarCnpj(
  dependencias: DependenciasDaConsulta,
  cnpj: Cnpj,
): Promise<ConsultaDoCnpj> {
  if (dependencias.receita) {
    try {
      const empresa = await empresaNaReceita(dependencias.receita, cnpj)
      if (empresa) return { situacao: 'ativa', empresa }
    } catch (erro) {
      console.warn('cnpj: banco da Receita fora', {
        evento: 'cnpj_receita_falhou',
        erro: (erro instanceof Error ? erro.name : 'erro').slice(0, 60),
      })
    }
  }

  const fetcher = dependencias.fetch ?? fetch
  let naoEncontrado = false
  for (const [nome, url] of SERVICOS) {
    let resposta: Resposta = 'falhou'
    try {
      resposta = await consultarServico(url(cnpj), fetcher)
    } catch (erro) {
      // O CNPJ é da empresa do cliente, não vai para o log.
      console.warn('cnpj: serviço de consulta fora', {
        evento: 'cnpj_servico_falhou',
        servico: nome,
        erro: (erro instanceof Error ? erro.name : 'erro').slice(0, 60),
      })
    }
    if (resposta === 'falhou') continue
    // Um serviço desatualizado pode não conhecer um CNPJ novo: o outro ainda é consultado.
    if (resposta.situacao === 'nao_encontrado') {
      naoEncontrado = true
      continue
    }
    return resposta
  }
  return { situacao: naoEncontrado ? 'nao_encontrado' : 'indisponivel' }
}
