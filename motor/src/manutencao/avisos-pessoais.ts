// Limpeza dos avisos de conversa pessoal gravados antes de 18/11/2026.
//
// O aviso do WhatsApp é gravado inteiro na entrada (texto, telefone, nome do contato, mídia) para
// nada se perder. Quando ele é de quem nenhuma campanha abordou, o processamento o marca como
// ignorado e, desde 18/11/2026, tira o corpo na mesma alteração (`marcarIgnorado`, em
// `shared/db/repos/avisos`). As linhas ignoradas antes disso ainda guardam a mensagem: esta tarefa
// as esvazia em lotes. A linha fica (é ela que barra o aviso repetido), com o tipo e o motivo.
//
// Só olha para o que chegou até `RECEBIDOS_ATE`: dali em diante nenhuma linha nasce com conteúdo
// para limpar, e a consulta não cresce com o uso. Idempotente: a linha já limpa não entra de novo.
// Depois que a contagem zerar em produção, a tarefa pode sair do código.
import type { D1Database } from '@cloudflare/workers-types'
import { repositorioDeAvisos } from '../../../shared/db/repos/avisos/avisos'
import type { Orcamento } from './orcamento'

/** Linhas esvaziadas por lote. */
export const LOTE_DE_AVISOS_PESSOAIS = 200

/** Lotes por execução: a limpeza não toma o orçamento das outras tarefas. */
export const LOTES_DE_AVISOS_PESSOAIS_POR_EXECUCAO = 10

/** Folga depois da publicação da correção: avisos recebidos até aqui podem ter ficado com corpo. */
export const RECEBIDOS_ATE = Date.UTC(2026, 11, 15)

/** Esvazia o corpo dos avisos antigos de conversa pessoal. Devolve quantas linhas limpou. */
export async function limparAvisosDeConversaPessoal(
  d1: D1Database,
  orcamento: Orcamento,
): Promise<number> {
  const repo = repositorioDeAvisos(d1)
  let limpas = 0
  for (let lote = 0; lote < LOTES_DE_AVISOS_PESSOAIS_POR_EXECUCAO && orcamento.resta(); lote += 1) {
    const saiu = await repo.esvaziarConversasPessoais(RECEBIDOS_ATE, LOTE_DE_AVISOS_PESSOAIS)
    orcamento.gastar()
    limpas += saiu
    if (saiu < LOTE_DE_AVISOS_PESSOAIS) break
  }
  return limpas
}
