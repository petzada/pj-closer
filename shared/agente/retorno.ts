// Lead que recusou e escreveu de novo tempos depois (decisão do fundador, `docs/prd.md`,
// seção 3): o bot só volta a responder se a nova mensagem mostrar, com clareza, interesse ligado à
// oferta do usuário. Mensagem ambígua, reclamação, cumprimento solto ou assunto alheio: continua
// bloqueado e a mensagem fica na caixa de entrada para o usuário decidir. Na dúvida, não reabrir.
//
// Chamada própria do agente, com saída estruturada. Não envia nada: quem reabre a conversa e tira o
// número da lista de bloqueio é o motor (`motor/src/avisos/responder.ts`).
import type { LeadParaOAgente, MensagemDoHistorico, PerfilParaOAgente } from '../contratos/agente'
import type { IdDoModelo, ModeloDeIA, UsoDoModelo } from '../contratos/ia'
import { historicoComHorario, mensagensNovasDoLead } from './decisao'
import { blocoDoLead, blocoDoPerfil, identidade } from './instrucoes'
import { somarUso, USO_ZERO } from './modelos/precos'

export interface PedidoDeRetornoAposRecusa {
  perfil: PerfilParaOAgente
  lead: LeadParaOAgente
  /** Histórico completo, com a recusa e as mensagens novas do lead no fim. */
  historico: MensagemDoHistorico[]
  /** Instante da avaliação (data de hoje para o modelo). Padrão: a última mensagem. */
  agora?: number
  sinal?: AbortSignal
}

export interface RetornoAposRecusa {
  /** `true` só com interesse claro na oferta do usuário. */
  reabrir: boolean
  /** Por que, em uma frase (para o registro e a caixa de entrada). */
  motivo: string
  modelo: IdDoModelo
  uso: UsoDoModelo
}

export const ESQUEMA_DO_RETORNO = {
  type: 'object',
  properties: {
    reabrir: {
      type: 'boolean',
      description:
        'true só se as mensagens novas mostram, com clareza, interesse no que a pessoa responsável vende. Na dúvida, false.',
    },
    motivo: { type: 'string', description: 'Uma frase curta explicando a decisão.' },
  },
  required: ['reabrir', 'motivo'],
  additionalProperties: false,
} as const

export function lerSaidaDoRetorno(json: unknown): { reabrir: boolean; motivo: string } | null {
  if (!json || typeof json !== 'object') return null
  const objeto = json as Record<string, unknown>
  if (typeof objeto.reabrir !== 'boolean') return null
  return { reabrir: objeto.reabrir, motivo: typeof objeto.motivo === 'string' ? objeto.motivo : '' }
}

export function instrucoesDoRetorno(perfil: PerfilParaOAgente, lead: LeadParaOAgente): string {
  return [
    identidade(perfil),
    `Esta empresa já tinha recusado o contato (ou pediu para parar), e a conversa foi encerrada. O número está bloqueado: ninguém manda mensagem para ela. Agora ela escreveu de novo. Sua tarefa NÃO é responder: é decidir se a conversa pode ser reaberta.`,
    `Como decidir (campo "reabrir"):
- true: só se as mensagens NOVAS do lead (depois da recusa) mostram, com clareza, interesse no que ${perfil.nomeDeApresentacao} vende, segundo o perfil abaixo. Exemplos: pede o serviço ou produto do perfil; pergunta preço, prazo ou como funciona; diz que mudou de ideia e quer conversar sobre a oferta; pede proposta.
- false em todo o resto: cumprimento solto ("oi", "bom dia"), mensagem ambígua, pergunta sobre quem é você ou de onde pegou o número, reclamação, irritação, pedido para parar, assunto que não tem a ver com a oferta, engano de número, mensagem vazia ou só mídia.
- Na dúvida, false. Reabrir sem interesse claro é pior do que deixar a mensagem para a pessoa responsável ler.
- Considere as datas: a recusa foi antes; conta o que o lead escreveu depois dela.`,
    blocoDoPerfil(perfil),
    blocoDoLead(lead),
    'Responda em JSON com os campos "reabrir" (true ou false) e "motivo" (uma frase).',
  ].join('\n\n')
}

/**
 * Decide se a conversa encerrada por recusa pode ser reaberta. Sem mensagem nova de texto, ou se o
 * modelo falhar no formato duas vezes, não reabre (na dúvida, não reabrir).
 */
export async function avaliarRetornoAposRecusa(
  modelo: ModeloDeIA,
  pedido: PedidoDeRetornoAposRecusa,
): Promise<RetornoAposRecusa> {
  const novas = mensagensNovasDoLead(pedido.historico)
  const comTexto = novas.some((m) => m.texto?.trim())
  if (!comTexto) {
    return {
      reabrir: false,
      motivo: 'O lead não mandou texto que dê para avaliar.',
      modelo: modelo.id,
      uso: USO_ZERO,
    }
  }

  const agora = pedido.agora ?? pedido.historico.at(-1)?.criadoEm ?? Date.now()
  const sistema = instrucoesDoRetorno(pedido.perfil, pedido.lead)
  const mensagens = historicoComHorario(pedido.historico, agora)
  let uso: UsoDoModelo = USO_ZERO
  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    const resposta = await modelo.gerar({
      sistema,
      mensagens,
      maxTokens: 200,
      temperatura: 0,
      esquemaJson: ESQUEMA_DO_RETORNO as unknown as Record<string, unknown>,
      sinal: pedido.sinal,
    })
    uso = somarUso(uso, resposta.uso)
    const saida = resposta.motivoDeParada === 'fim' ? lerSaidaDoRetorno(resposta.json) : null
    if (saida) {
      return {
        reabrir: saida.reabrir,
        motivo: saida.motivo.trim().slice(0, 300) || (saida.reabrir ? 'Interesse claro.' : ''),
        modelo: modelo.id,
        uso,
      }
    }
  }
  return {
    reabrir: false,
    motivo: 'Não foi possível avaliar a mensagem; ela fica para a pessoa responsável.',
    modelo: modelo.id,
    uso,
  }
}
