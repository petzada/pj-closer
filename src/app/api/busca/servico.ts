// Leituras que as telas de busca e de campanhas fazem no servidor, montadas só com os repositórios
// de `shared/` (sem consulta própria ao banco). Usadas pelas rotas de API e pelas páginas.
import type { D1Database } from '@cloudflare/workers-types'
import type { IdConta } from '@shared/contratos/conta'
import {
  repositorioDeCampanhas,
  type CampanhaComAndamento,
  type LeadDaCampanha,
} from '@shared/db/repos/campanhas/campanhas'
import { vendedoresDaConta, type VendedorDaConta } from '@shared/db/repos/adicionais/vigor'
import { repositorioDeConexoes } from '@shared/db/repos/conexoes/conexoes'
import { repositorioDeLeads, type Lead } from '@shared/db/repos/leads/leads'
import { repositorioDePerfil } from '@shared/db/repos/perfil/perfil'
import { limparNomeParaConversa } from '@shared/agente/nome-da-empresa'
import { perfilVendeSite } from '@shared/agente/oferta'
import type { ResultadoDaBusca } from '@shared/places/busca'
import type {
  BuscaAnterior,
  BuscaNaTela,
  CampanhaNaTela,
  EmpresaDaBusca,
  EmpresaDaCampanha,
  ResumoDaBusca,
  VendedorNaTela,
} from './tipos'
import { vendedorPrincipalDa, type IdVendedor } from '@shared/contratos/vendedor'

export const BUSCAS_ANTERIORES_NA_TELA = 10

/**
 * Instância de um número conectado da conta: a busca aceita qualquer vendedor conectado (seção 16),
 * o principal primeiro e depois os adicionais por ordem de criação. Só confere WhatsApp com ela.
 * `null` quer dizer que a busca não pode rodar (nenhum número conectado: sem número, aguardando o
 * QR, caído ou banido).
 */
export async function instanciaConectada(d1: D1Database, contaId: IdConta): Promise<string | null> {
  const principal = vendedorPrincipalDa(contaId)
  const vivas = await repositorioDeConexoes(d1, contaId, principal).vivasDaConta()
  const conectadas = vivas
    .filter((conexao) => conexao.estado === 'conectada')
    .sort((a, b) => Number(b.vendedorId === principal) - Number(a.vendedorId === principal))
  return conectadas[0]?.instancia ?? null
}

/**
 * Vendedor dono de cada lead pedido que tem dono (`repositorioDeLeads.donosEntre`: já abordado por
 * ele, ou o mesmo CNPJ), com o nome que a tela mostra. Lead sem dono fica fora do mapa.
 */
export async function donosNaTela(
  d1: D1Database,
  contaId: IdConta,
  leadIds: string[],
): Promise<Map<string, VendedorNaTela>> {
  if (leadIds.length === 0) return new Map()
  const [donos, vendedores] = await Promise.all([
    repositorioDeLeads(d1, contaId).donosEntre(leadIds),
    vendedoresDaConta(d1, contaId),
  ])
  const nomes = new Map(vendedores.map((v) => [v.id, v.nome]))
  const mapa = new Map<string, VendedorNaTela>()
  for (const [leadId, vendedorId] of donos) {
    mapa.set(leadId, { id: vendedorId, nome: nomes.get(vendedorId) ?? 'outro vendedor' })
  }
  return mapa
}

/**
 * Nome como se fala na conversa (tema 9): o gravado (editado pelo usuário ou dado pela IA) ou, sem
 * ele, a limpeza por regra, calculada na hora e nunca gravada.
 */
export function nomeNaConversaDoLead(
  lead: Pick<Lead, 'nome' | 'nomeNaConversa' | 'cidade'>,
): string {
  return lead.nomeNaConversa ?? limparNomeParaConversa(lead.nome, lead.cidade)
}

/** Quantas empresas que podem ser escolhidas vêm marcadas e quantas foram separadas pela triagem. */
export function resumoDaBusca(empresas: readonly EmpresaDaBusca[]): ResumoDaBusca {
  const escolhiveis = empresas.filter((empresa) => !empresa.usada)
  const separadas = escolhiveis.filter((empresa) => empresa.triagem === 'fora_do_ramo').length
  return { prontas: escolhiveis.length - separadas, separadas }
}

/**
 * Como a opção "Só empresas sem site" abre na busca nova (tema 2, item 3): a última escolha da conta
 * numa busca do Google; sem nenhuma, ligada quando o perfil do vendedor principal vende site,
 * landing page ou presença online (`perfilVendeSite`, a mesma leitura do agente) e desligada nos
 * outros.
 */
export async function semSitePadrao(d1: D1Database, contaId: IdConta): Promise<boolean> {
  const escolha = await repositorioDeLeads(d1, contaId).escolhaDeSemSiteNaUltimaBusca()
  if (escolha !== null) return escolha
  const perfil = await repositorioDePerfil(d1, contaId, vendedorPrincipalDa(contaId)).obter()
  if (!perfil) return false
  return perfilVendeSite({ texto: perfil.texto ?? '', trilha: perfil.trilha ?? undefined })
}

/**
 * Empresa da busca para a tela, sem o telefone. `livre` vem do repositório de leads (nunca
 * abordada, fora de qualquer campanha e sem conversa): o que não está livre aparece como usada.
 * `dono`: o vendedor dono da empresa, se tem (`donosNaTela`).
 */
export function empresaDaBusca(
  lead: Lead,
  livre: boolean,
  dono: VendedorNaTela | null = null,
): EmpresaDaBusca {
  return {
    id: lead.id,
    nome: lead.nome,
    nomeNaConversa: nomeNaConversaDoLead(lead),
    nomeEditado: lead.nomeEditadoEm !== null,
    categoria: lead.categoria,
    cidade: lead.cidade,
    grupo: lead.classificacaoDeSite,
    avaliacoes: lead.avaliacoes,
    nota: lead.nota,
    triagem: lead.triagem,
    motivoDaTriagem: lead.motivoDaTriagem,
    usada: !livre,
    comVendedor: dono,
    whatsappConfirmado: lead.whatsapp === 'confirmado',
  }
}

/**
 * Resultado de uma busca recém-feita, no formato da tela. `livres` são os leads da busca que
 * continuam livres (`livresEntre` do repositório): a busca nova pode trazer empresa que a conta já
 * tinha e já usou. `donos`: o vendedor dono de cada empresa que tem (`donosNaTela`).
 */
export function buscaNovaNaTela(
  pedido: { nicho: string; cidade: string; semSite?: boolean },
  resultado: ResultadoDaBusca,
  livres: ReadonlySet<string>,
  donos: ReadonlyMap<string, VendedorNaTela> = new Map(),
): BuscaNaTela {
  const empresas = resultado.leads.map((lead) =>
    empresaDaBusca(lead, livres.has(lead.id), donos.get(lead.id) ?? null),
  )
  return {
    buscaId: resultado.buscaId,
    nicho: pedido.nicho,
    cidade: pedido.cidade,
    reaberta: false,
    semSite: pedido.semSite ?? false,
    empresas,
    resultadosBrutos: resultado.resultadosBrutos,
    incompleta: resultado.paginacaoInterrompida,
    verificacao: resultado.verificacao,
    funil: resultado.funil,
    resumo: resumoDaBusca(empresas),
    triagem: resultado.triagem,
  }
}

/**
 * Reabre uma busca já feita, só com as empresas que continuam livres (nunca abordadas, fora de
 * qualquer campanha e sem conversa). Não chama o Google nem o WhatsApp. `null` se a busca não é
 * da conta ou não é do Google.
 */
export async function reabrirBusca(
  d1: D1Database,
  contaId: IdConta,
  buscaId: string,
): Promise<BuscaNaTela | null> {
  const repo = repositorioDeLeads(d1, contaId)
  const busca = await repo.obterBusca(buscaId)
  // A busca da Receita se reabre na tela das empresas novas, com o resultado dela.
  if (!busca || busca.fonte !== 'google') return null
  const livres = await repo.listarLivresDaBusca(buscaId)
  // Livre ainda pode ter dono: a mesma empresa (CNPJ) abordada por um vendedor com outro telefone.
  const donos = await donosNaTela(
    d1,
    contaId,
    livres.map((lead) => lead.id),
  )
  // Lead livre já saiu filtrado do repositório: nenhum está em campanha.
  const empresas = livres.map((lead) => empresaDaBusca(lead, true, donos.get(lead.id) ?? null))
  return {
    buscaId: busca.id,
    nicho: busca.nicho,
    cidade: busca.cidade,
    reaberta: true,
    // As buscas de antes da RF10 também filtravam por site: a coluna diz o que valeu em cada uma.
    semSite: busca.semSite,
    empresas,
    resultadosBrutos: busca.resultadosBrutos,
    incompleta: false,
    verificacao: busca.verificacao,
    funil: null,
    resumo: resumoDaBusca(empresas),
    triagem: null,
  }
}

/**
 * Últimas buscas do Google da conta que ainda têm empresas livres, a mais recente primeiro. As da
 * Receita ficam na tela das empresas novas.
 */
export async function buscasAnteriores(d1: D1Database, contaId: IdConta): Promise<BuscaAnterior[]> {
  const buscas = await repositorioDeLeads(d1, contaId).listarBuscasComLeadsLivres(
    BUSCAS_ANTERIORES_NA_TELA,
  )
  return buscas.map(({ livres, ...busca }) => ({ ...busca, naoUsadas: livres }))
}

/**
 * Campanha para a tela, com o vendedor dela e a espera quando ele está fora de vigor (adicional
 * vencido: as campanhas dele não recebem envio; seção 16). `vendedores`: os da conta
 * (`vendedoresDaConta`).
 */
export function campanhaNaTela(
  campanha: CampanhaComAndamento,
  vendedores: readonly VendedorDaConta[] = [],
): CampanhaNaTela {
  const vendedorId = campanha.vendedorId
  const vendedor = vendedores.find((v) => v.id === vendedorId)
  return {
    id: campanha.id,
    vendedor: { id: vendedorId, nome: vendedor?.nome ?? 'Vendedor principal' },
    espera: vendedor && !vendedor.emVigor ? 'vendedor_fora_de_vigor' : null,
    nome: campanha.nome,
    estilo: campanha.estilo,
    mensagemPropria: campanha.abordagemPropria !== null,
    estado: campanha.estado,
    andamento: campanha.andamento,
    emFoco: campanha.emFoco,
    focoAutomaticoEm: campanha.focoAutomaticoEm,
  }
}

/** Campanhas da conta na ordem da fila; com `vendedorId`, só as daquele vendedor. */
export async function campanhasNaTela(
  d1: D1Database,
  contaId: IdConta,
  vendedorId?: IdVendedor,
): Promise<CampanhaNaTela[]> {
  const [lista, vendedores] = await Promise.all([
    repositorioDeCampanhas(d1, contaId).listar({ vendedorId }),
    vendedoresDaConta(d1, contaId),
  ])
  return lista.map((campanha) => campanhaNaTela(campanha, vendedores))
}

/** Empresa de uma campanha para a tela: sem o telefone. */
export function empresaDaCampanha(lead: LeadDaCampanha): EmpresaDaCampanha {
  return {
    leadId: lead.leadId,
    nome: lead.nome,
    nomeNaConversa: nomeNaConversaDoLead(lead),
    categoria: lead.categoria,
    cidade: lead.cidade,
    estado: lead.estado,
    motivoDoCancelamento: lead.motivoDoCancelamento,
    enviadoEm: lead.enviadoEm,
    conversaId: lead.conversaId,
    estagio: lead.estagio,
    mensagemEditada: lead.mensagemEditada,
  }
}

export const LIMITE_DE_EMPRESAS_DA_CAMPANHA = 500

export async function empresasDaCampanha(
  d1: D1Database,
  contaId: IdConta,
  campanhaId: string,
): Promise<EmpresaDaCampanha[]> {
  const leads = await repositorioDeCampanhas(d1, contaId).listarLeads(campanhaId, {
    limite: LIMITE_DE_EMPRESAS_DA_CAMPANHA,
  })
  return leads.map(empresaDaCampanha)
}
