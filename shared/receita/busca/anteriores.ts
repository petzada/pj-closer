// Buscas anteriores da Receita (R7.3): a entrada da tela, com a cota, e "Ver empresas" de uma
// busca, só com as empresas que continuam livres (nunca abordadas, fora de campanha e sem
// conversa), como a busca do Google faz ao reabrir. Não lê a base de novo para filtrar: só para o
// bairro, que o lead não guarda.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '../../contratos/conta'
import type {
  BuscaAnteriorDaReceita,
  EmpresaDaReceita,
  Municipio,
  PorteDaReceita,
  RespostaDasBuscasDaReceita,
  RespostaDasEmpresasDaBusca,
} from '../../contratos/receita'
import { PREFIXO_DO_LUGAR_DA_RECEITA } from '../../contratos/receita'
import { cotaDaReceita } from '../../cotas/receita'
import { repositorioDeLeads } from '../../db/repos/leads/leads'
import { empresasPorCnpjs, municipiosPorCodigos } from '../../db/repos/receita/base'
import { repositorioDeBuscasDaReceita, type BuscaDaReceita } from '../../db/repos/receita/buscas'

/** Quantas buscas anteriores a entrada mostra. */
export const BUSCAS_ANTERIORES_DA_RECEITA = 20

function buscaAnterior(
  busca: BuscaDaReceita,
  cidades: Map<string, Municipio>,
): BuscaAnteriorDaReceita {
  return {
    id: busca.id,
    nicho: busca.nicho,
    filtros: busca.filtros,
    // Município que sumiu da tabela (não deveria): fica o nome gravado na busca.
    cidade: cidades.get(busca.filtros.municipio) ?? {
      codigo: busca.filtros.municipio,
      nome: busca.cidade,
      uf: '',
    },
    empresas: busca.resultadosAproveitaveis,
    criadoEm: busca.criadoEm,
  }
}

/** A cota da Receita e as últimas buscas da conta, a mais recente primeiro. */
export async function buscasAnterioresDaReceita(
  dependencias: { d1: D1Database; receita: D1Database; agora?: () => number },
  contaId: IdConta,
): Promise<RespostaDasBuscasDaReceita> {
  const { d1, receita } = dependencias
  const agora = (dependencias.agora ?? Date.now)()
  const [cota, buscas] = await Promise.all([
    cotaDaReceita(d1, contaId, agora),
    repositorioDeBuscasDaReceita(d1, contaId).listar(BUSCAS_ANTERIORES_DA_RECEITA),
  ])
  const cidades = await municipiosPorCodigos(
    receita,
    buscas.map((busca) => busca.filtros.municipio),
  )
  return { cota, buscas: buscas.map((busca) => buscaAnterior(busca, cidades)) }
}

/** "Ver empresas": a busca e as empresas dela que continuam livres. `null` fora da conta. */
export async function empresasDaBuscaDaReceita(
  dependencias: { d1: D1Database; receita: D1Database },
  contaId: IdConta,
  buscaId: string,
): Promise<RespostaDasEmpresasDaBusca | null> {
  const { d1, receita } = dependencias
  const busca = await repositorioDeBuscasDaReceita(d1, contaId).obter(buscaId)
  if (!busca) return null
  const [cidades, livres] = await Promise.all([
    municipiosPorCodigos(receita, [busca.filtros.municipio]),
    repositorioDeLeads(d1, contaId).listarLivresDaBusca(buscaId),
  ])
  const daReceita = livres.filter(
    (lead) => lead.origem === 'receita' && lead.cnpj && lead.abertaEm !== null && lead.porte,
  )
  const naBase = await empresasPorCnpjs(
    receita,
    daReceita.map((lead) => lead.cnpj!),
  )
  const empresas: EmpresaDaReceita[] = daReceita.map((lead) => ({
    leadId: lead.id,
    cnpj: lead.cnpj ?? lead.lugarId.slice(PREFIXO_DO_LUGAR_DA_RECEITA.length),
    nome: lead.nome,
    categoria: lead.categoria ?? '',
    porte: lead.porte as PorteDaReceita,
    abertaEm: lead.abertaEm!,
    bairro: naBase.get(lead.cnpj!)?.bairro ?? null,
    telefone: lead.telefone,
    whatsapp: lead.whatsapp === 'confirmado' ? 'confirmado' : 'nao_confirmado',
    jaEraLead: false,
  }))
  return { busca: buscaAnterior(busca, cidades), empresas }
}
