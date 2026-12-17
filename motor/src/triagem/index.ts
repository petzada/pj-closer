// Rotina da triagem (tema 9, item 5 das melhorias do feedback): dá nome para conversa e gênero, pela
// IA, às empresas que já estão na fila (abordagem pendente) e nunca foram tratadas, até zerar.
//
// - A cada rodada, no máximo `TETO_POR_RODADA` empresas, em lotes de `LOTE_DA_ROTINA` por conta
//   (uma chamada por lote, no modelo mais barato configurado). A escolha é aleatória: uma empresa
//   que a IA não resolve não trava as outras.
// - Grava só no lead ainda sem nome e nunca editado pelo usuário: repetir é inofensivo.
// - Gasto único da plataforma, não do cliente: o uso de IA vai para o log
//   (`triagem_uso_da_plataforma`), não para o custo da conta.
// - Sem IA configurada, não faz nada: na hora do envio vale a limpeza por regra.
// - Sem repetir IA (#564): o lead que a IA respondeu sem nome é marcado (`triagem_tentada_em`) e
//   só volta uma vez, 24 h depois; na segunda resposta sem nome sai da rotina e segue pela limpeza
//   por regra. Falha da IA ou da rede (lote inteiro sem resposta) não marca: volta na próxima rodada.
//
// Registrada em `motor/src/registro.ts` (a cada 5 minutos).
import { criarModelo, type AmbienteDoModelo } from '../../../shared/agente/modelos'
import { comMedicao } from '../../../shared/agente/modelos/medicao'
import { triarEmpresas } from '../../../shared/agente/triagem'
import type { IdConta } from '../../../shared/contratos/conta'
import type { ModeloDeIA } from '../../../shared/contratos/ia'
import {
  leadsSemNomeNaFila,
  repositorioDeLeads,
  type LeadSemNome,
  type NomeDaIa,
} from '../../../shared/db/repos/leads/leads'
import { modeloMaisBarato } from '../../../shared/receita/busca/sugestao'
import type { ModuloDoMotor } from '../modulo'
import type { D1Database } from '@cloudflare/workers-types'

/** Empresas tratadas por rodada, somando todas as contas. */
export const TETO_POR_RODADA = 40

/** Empresas por chamada à IA (todas da mesma conta). */
export const LOTE_DA_ROTINA = 20

export interface DependenciasDaRotina {
  d1: D1Database
  /** Relógio da rodada (ms). Padrão: `Date.now()`. */
  agora?: number
  /** O modelo da rodada, ou `null` sem IA configurada. */
  modelo: () => ModeloDeIA | null
}

export interface ResumoDaRotina {
  tratadas: number
  /** Empresas que a IA respondeu sem nome (marcadas para não repetir a chamada). */
  semNome: number
  /** Lotes em que a IA falhou (as empresas voltam na próxima rodada). */
  lotesQueFalharam: number
}

/** O modelo mais barato configurado, com o uso no log como custo da plataforma. */
export function modeloDaPlataforma(ambiente: AmbienteDoModelo): ModeloDeIA | null {
  const id = modeloMaisBarato(ambiente)
  if (!id) return null
  return comMedicao(criarModelo(ambiente, id), async ({ modelo, uso }) => {
    console.log('triagem: uso de IA da plataforma', {
      evento: 'triagem_uso_da_plataforma',
      modelo,
      tokensEntrada: uso.tokensEntrada,
      tokensEmCache: uso.tokensEmCache ?? 0,
      tokensSaida: uso.tokensSaida,
    })
  })
}

function emLotesPorConta(leads: LeadSemNome[]): { contaId: IdConta; leads: LeadSemNome[] }[] {
  const porConta = new Map<IdConta, LeadSemNome[]>()
  for (const lead of leads)
    porConta.set(lead.contaId, [...(porConta.get(lead.contaId) ?? []), lead])
  const lotes: { contaId: IdConta; leads: LeadSemNome[] }[] = []
  for (const [contaId, daConta] of porConta) {
    for (let i = 0; i < daConta.length; i += LOTE_DA_ROTINA) {
      lotes.push({ contaId, leads: daConta.slice(i, i + LOTE_DA_ROTINA) })
    }
  }
  return lotes
}

/** Uma rodada: lê até `TETO_POR_RODADA` empresas, chama a IA por lote e grava os nomes. */
export async function rotinaDaTriagem(deps: DependenciasDaRotina): Promise<ResumoDaRotina> {
  const agora = deps.agora ?? Date.now()
  const resumo: ResumoDaRotina = { tratadas: 0, semNome: 0, lotesQueFalharam: 0 }
  const pendentes = await leadsSemNomeNaFila(deps.d1, TETO_POR_RODADA, agora)
  if (pendentes.length === 0) return resumo
  const modelo = deps.modelo()
  if (!modelo) return resumo
  for (const lote of emLotesPorConta(pendentes)) {
    const resultados = await triarEmpresas(modelo, {
      nicho: null,
      empresas: lote.leads.map((lead) => ({
        id: lead.id,
        nome: lead.nome,
        categoria: lead.categoria,
      })),
    })
    if (!resultados) {
      resumo.lotesQueFalharam += 1
      continue
    }
    const nomes: NomeDaIa[] = []
    const semNome: string[] = []
    for (const lead of lote.leads) {
      const resultado = resultados.get(lead.id)
      if (!resultado?.nomeNaConversa) {
        semNome.push(lead.id)
        continue
      }
      nomes.push({
        id: lead.id,
        nomeNaConversa: resultado.nomeNaConversa,
        generoDoNome: resultado.generoDoNome,
      })
    }
    const repo = repositorioDeLeads(deps.d1, lote.contaId)
    await repo.gravarNomesDaIa(nomes)
    await repo.marcarTriagemTentada(semNome, agora)
    resumo.tratadas += nomes.length
    resumo.semNome += semNome.length
  }
  return resumo
}

/**
 * A rotina como o motor chama (`ModuloDoMotor.rotina`), pronta para o registro. Lança só quando
 * todos os lotes falharam, para o registro de rotinas mostrar o problema.
 */
export async function rotina({
  ambiente,
}: {
  ambiente: AmbienteDoModelo & { DB: D1Database }
}): Promise<void> {
  const resumo = await rotinaDaTriagem({
    d1: ambiente.DB,
    modelo: () => modeloDaPlataforma(ambiente),
  })
  if (resumo.tratadas > 0 || resumo.semNome > 0 || resumo.lotesQueFalharam > 0) {
    console.log('triagem: rotina dos nomes da fila', { evento: 'triagem_rotina', ...resumo })
  }
  if (resumo.tratadas === 0 && resumo.semNome === 0 && resumo.lotesQueFalharam > 0) {
    throw new Error(`Triagem: a IA falhou em ${resumo.lotesQueFalharam} lote(s) da fila.`)
  }
}

export const modulo: ModuloDoMotor = {
  nome: 'triagem',
  rotina: ({ ambiente }) => rotina({ ambiente }),
}
