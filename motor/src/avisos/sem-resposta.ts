// Resposta do bot que se perdeu (rotina do módulo `avisos`, a cada 5 minutos).
//
// O evento `conversa.responder` só é publicado quando a mensagem do lead é processada (e na
// devolução ao bot). Se o tratamento falha em todas as entregas da fila (IA fora do ar, número
// desconectado por mais de uns 15 minutos), a fila descarta o evento: a conversa continua "com o
// bot", o lead fica sem resposta e ninguém é avisado. Esta varredura acha essas conversas e as
// passa ao usuário pelo caminho normal de passagem (plataforma, e-mail e WhatsApp), com motivo
// próprio. Nesta passagem o lead não recebe o aviso automático (`motor/src/passagem/passagem.ts`):
// a última mensagem da conversa continua sendo a dele. A varredura não tenta responder de novo:
// quem chegou aqui já esgotou as tentativas da fila, e a pessoa pode devolver a conversa ao bot
// quando quiser (aí ele responde).
//
// "Decidiu não responder" x "falhou": com a conversa ainda do bot e a última mensagem do lead, ele
// só deixa de responder de propósito em cinco casos, tratados aqui: assinatura que não libera o bot,
// número na lista de bloqueio, leva do lead só de resposta automática de atendimento pela regra
// fixa, ação `aguardar` do modelo (atendente virtual da empresa; `responder.ts` grava a marca
// `aguardando:<id da mensagem>` em `eventos_de_saude`, lida aqui sem chamar IA) — esses ficam de
// fora: a mensagem segue só na caixa de entrada — e envio recusado pelo provedor sem nova
// tentativa, como o erro 463 (entra: a resposta ficou como falha e a pessoa precisa saber).
import { soRespostaAutomatica } from '../../../shared/agente'
import type { IdConta } from '../../../shared/contratos/conta'
import { HORA_MS, MINUTO_MS } from '../../../shared/contratos/tempo'
import {
  repositorioDeConversas,
  vendedorDaConversa,
} from '../../../shared/db/repos/conversas/conversas'
import {
  conversasSemRespostaDoBot,
  passagensDesde,
  type ConversaSemResposta,
} from '../../../shared/db/repos/conversas/sem-resposta'
import { dataEHora } from '../../../shared/email/textos'
import { repositorioDeBloqueios } from '../../../shared/db/repos/protecao/protecao'
import { repositorioDeSaude } from '../../../shared/db/repos/saude/saude'
import { repositorioDeAprovacao } from '../../../shared/db/repos/aprovacao/aprovacao'
import {
  ATRASO_MAXIMO_DA_RESPOSTA_S,
  atingiuTetoDeMensagens,
  meiaNoiteDeBrasilia,
} from '../../../shared/regras'
import type { ContextoDoMotor } from '../modulo'
import { assinaturaPermiteOBot, idDoAguardo, pedirPassagem } from './responder'
import { situacaoDoVendedor } from '../../../shared/vendedores/vigencia'

/** Novas entregas da fila de avisos depois da primeira (`max_retries` em `motor/wrangler.jsonc`). */
export const NOVAS_ENTREGAS_DA_FILA = 5

/**
 * Soma das esperas entre as entregas de um evento que falha sempre. A fórmula é a de
 * `atrasoDaNovaTentativa` em `motor/src/index.ts` (30 s, 1 min, 2 min... até 15 min); se ela ou o
 * `max_retries` mudarem, mude aqui também. Hoje: 30 + 60 + 120 + 240 + 480 = 930 segundos.
 */
export const ESPERA_DAS_NOVAS_ENTREGAS_S = Array.from({ length: NOVAS_ENTREGAS_DA_FILA }, (_, i) =>
  Math.min(900, 30 * 2 ** i),
).reduce((soma, atraso) => soma + atraso, 0)

/** Folga para o tempo de cada tentativa (IA, "digitando", provedor) e para o gatilho de um minuto. */
export const FOLGA_DA_VARREDURA_MS = 5 * MINUTO_MS

/**
 * Conversa parada há mais que isto, com a última mensagem do lead, perdeu a resposta: é o maior
 * atraso normal da resposta (45 s) mais todas as novas entregas da fila (15 min 30 s) mais a folga.
 * Hoje: 21 minutos e 15 segundos. O relógio é o da última mudança da conversa (mensagem recebida
 * ou devolução ao bot), não o horário que o WhatsApp informa: aviso que chega atrasado não é
 * varrido antes de o bot ter a chance dele.
 */
export const PRAZO_SEM_RESPOSTA_MS =
  (ATRASO_MAXIMO_DA_RESPOSTA_S + ESPERA_DAS_NOVAS_ENTREGAS_S) * 1000 + FOLGA_DA_VARREDURA_MS

/**
 * Mensagem recebida há mais que isto já não é ressuscitada. Curta de propósito: na primeira rodada
 * depois de um deploy ou da volta de uma queda, só entra o que ficou sem resposta nas últimas horas.
 */
export const JANELA_SEM_RESPOSTA_MS = 6 * HORA_MS
/**
 * No máximo quantas conversas a varredura olha e quantas passa por rodada; ao chegar ao limite de
 * passagens ela para. As candidatas vêm em páginas: as que ficam de fora de propósito (sem
 * assinatura, número bloqueado, teto, resposta automática) continuam na lista por horas, e sem
 * paginar elas tapariam a vez das que perderam a resposta de fato.
 *
 * Consultas ao banco por rodada, no pior caso (100 candidatas, cada uma de uma conta diferente):
 * 2 de página; por conta, 2 da assinatura e 1 da contagem do dia (uma vez por conta na rodada); 1
 * de bloqueio, 1 do histórico (resposta automática) e 1 da marca do `aguardar` por candidata que
 * passou pelas anteriores; 1 alteração por conversa passada. Ou seja, 2 + 100 x 6 + 20 = 622. Sem
 * candidata nenhuma (o caso normal), 1 consulta.
 */
export const LIMITE_DE_CANDIDATAS = 100
export const PAGINA_DE_CANDIDATAS = 50
export const LIMITE_DE_PASSAGENS = 20
/**
 * No máximo quantas conversas de uma mesma conta passam por rodada: o dono da conta recebe os
 * avisos aos poucos (e-mail e WhatsApp), e uma conta com muitas perdas não gasta a rodada inteira.
 */
export const LIMITE_DE_PASSAGENS_POR_CONTA = 3
/**
 * No máximo quantas passagens por resposta perdida uma conta tem por dia (de Brasília): numa queda
 * longa da IA, o dono recebe alguns avisos, não dezenas. Passado o teto, as conversas ficam como
 * estão (com o bot, na caixa de entrada) e só entram no dia seguinte se ainda estiverem na janela.
 */
export const LIMITE_DE_PASSAGENS_POR_CONTA_POR_DIA = 6

/**
 * Resumo da passagem. Traz quando a mensagem do lead chegou e quando a perda foi constatada: é o
 * que diferencia uma perda da outra na mesma conversa. O registro da passagem é idempotente por
 * conta, conversa, motivo e resumo; com um resumo constante, a segunda perda cairia na passagem
 * antiga (já devolvida) e ninguém seria avisado.
 */
export function resumoSemResposta(recebidaEm: number, constatadaEm: number): string {
  return `O PJ Closer não conseguiu responder a mensagem que a empresa mandou em ${dataEHora(recebidaEm)} (falha técnica, constatada em ${dataEHora(constatadaEm)}). A conversa espera a sua resposta.`
}

function texto(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 300)
}

/**
 * Passa ao usuário as conversas em que a resposta do bot se perdeu. Devolve quantas passou. Rodar
 * de novo não passa duas vezes: a conversa passada deixa de estar com o bot. O erro de uma conversa
 * não impede as outras.
 */
export async function passarConversasSemResposta(
  contexto: ContextoDoMotor,
  limites: {
    candidatas?: number
    pagina?: number
    passagens?: number
    porConta?: number
    porContaPorDia?: number
  } = {},
): Promise<number> {
  const { agora, ambiente } = contexto
  const paradaAte = agora - PRAZO_SEM_RESPOSTA_MS
  const desde = agora - JANELA_SEM_RESPOSTA_MS
  const maximo = limites.passagens ?? LIMITE_DE_PASSAGENS
  const maximoDeCandidatas = limites.candidatas ?? LIMITE_DE_CANDIDATAS
  const tamanhoDaPagina = limites.pagina ?? PAGINA_DE_CANDIDATAS
  const maximoPorConta = limites.porConta ?? LIMITE_DE_PASSAGENS_POR_CONTA
  const maximoPorDia = limites.porContaPorDia ?? LIMITE_DE_PASSAGENS_POR_CONTA_POR_DIA
  const inicioDoDia = meiaNoiteDeBrasilia(agora)
  const bloqueios = repositorioDeBloqueios(ambiente.DB)

  /** O que já se sabe de cada conta nesta rodada (uma consulta de cada tipo por conta). */
  interface Conta {
    passadasNaRodada: number
    assinaturaLibera?: boolean
    /** Passagens por resposta perdida de hoje, contando as desta rodada. */
    passadasNoDia?: number
  }
  const contas = new Map<IdConta, Conta>()
  const daConta = (contaId: IdConta): Conta => {
    let conta = contas.get(contaId)
    if (!conta) contas.set(contaId, (conta = { passadasNaRodada: 0 }))
    return conta
  }

  let passadas = 0
  let vistas = 0
  let cursor: ConversaSemResposta | undefined
  while (passadas < maximo && vistas < maximoDeCandidatas) {
    const pagina = await conversasSemRespostaDoBot(
      ambiente.DB,
      { mexidaDesde: desde, paradaAte },
      Math.min(tamanhoDaPagina, maximoDeCandidatas - vistas),
      cursor,
    )
    if (pagina.length === 0) break
    vistas += pagina.length
    cursor = pagina[pagina.length - 1]
    for (const candidata of pagina) {
      // Limite da rodada atingido: a varredura para aqui.
      if (passadas >= maximo) return passadas
      if (await tratar(candidata)) passadas += 1
    }
    if (pagina.length < tamanhoDaPagina) break
  }
  return passadas

  /**
   * Passa a conversa ao usuário se a resposta se perdeu mesmo. As exclusões vão da mais barata
   * para a mais cara: o que veio na própria consulta, depois uma consulta por conta (assinatura e
   * teto do dia), depois a do bloqueio, por conversa, e por último o histórico, só para conferir
   * se a leva do lead é resposta automática.
   */
  async function tratar(candidata: ConversaSemResposta): Promise<boolean> {
    const { contaId, conversaId, ultimaRecebidaEm } = candidata
    try {
      // `criado_em` é quando a mensagem chegou aqui (o horário do WhatsApp pode ser bem anterior).
      if (ultimaRecebidaEm === null || ultimaRecebidaEm > paradaAte || ultimaRecebidaEm < desde)
        return false
      // Teto de mensagens: o bot já não responderia; a passagem por teto é dele (`responder.ts`).
      if (atingiuTetoDeMensagens(candidata.mensagensDoBot, candidata.estagio ?? 'abordado'))
        return false
      const conta = daConta(contaId)
      // A conta já teve as dela nesta rodada: as demais ficam para a próxima.
      if (conta.passadasNaRodada >= maximoPorConta) return false
      // Silêncio de propósito: assinatura que não libera o bot.
      conta.assinaturaLibera ??= await assinaturaPermiteOBot(contexto, contaId)
      if (!conta.assinaturaLibera) return false
      // Teto do dia da conta.
      conta.passadasNoDia ??= await passagensDesde(
        ambiente.DB,
        contaId,
        'sem_resposta_do_assistente',
        inicioDoDia,
      )
      if (conta.passadasNoDia >= maximoPorDia) return false
      // Silêncio de propósito: número na lista de bloqueio.
      if (candidata.telefone && (await bloqueios.estaBloqueado(candidata.telefone))) return false
      // Silêncio de propósito: a leva nova do lead é só resposta automática de atendimento
      // (`responder.ts`); o bot espera uma pessoa da empresa escrever.
      const repo = repositorioDeConversas(ambiente.DB, contaId)
      // Silêncio de propósito: o vendedor adicional da conversa não está em vigor (vaga vencida ou
      // encerrada) e o bot dele não responde (`responder.ts`).
      const conversa = await repo.obter(conversaId)
      if (!conversa) return false
      const situacao = await situacaoDoVendedor(
        ambiente.DB,
        contaId,
        vendedorDaConversa(conversa),
        agora,
      )
      if (!situacao.pode) return false
      // Silêncio de propósito: a resposta do bot espera o gestor na aprovação das 20 primeiras
      // conversas (RF29). Os avisos ao gestor são da rotina do módulo `conversa`.
      if (await repositorioDeAprovacao(ambiente.DB, contaId).pendenteDaConversa(conversaId))
        return false
      const historico = await repo.historico(conversaId)
      if (soRespostaAutomatica(historico)) return false
      // Silêncio de propósito: o modelo escolheu `aguardar` (atendente virtual da empresa) para
      // esta mesma última mensagem do lead. A marca é por mensagem: o que o lead (ou uma pessoa da
      // empresa) escrever depois não tem marca, e se a resposta a isso se perder, entra.
      const ultima = historico.at(-1)
      if (
        ultima?.autor === 'lead' &&
        (await repositorioDeSaude(ambiente.DB, contaId, vendedorDaConversa(conversa)).eventoExiste(
          idDoAguardo(ultima.id),
        ))
      )
        return false

      await pedirPassagem(contexto, repo, {
        contaId,
        conversaId,
        motivo: 'sem_resposta_do_assistente',
        resumo: resumoSemResposta(ultimaRecebidaEm, agora),
      })
      conta.passadasNaRodada += 1
      conta.passadasNoDia += 1
      console.error('resposta do bot perdida: conversa passada ao usuário', {
        evento: 'resposta_perdida_passada_ao_usuario',
        contaId,
        conversaId,
        esperandoHaMs: agora - ultimaRecebidaEm,
      })
      return true
    } catch (erro) {
      console.error('varredura de respostas perdidas: falha numa conversa', {
        contaId,
        conversaId,
        erro: texto(erro),
      })
      return false
    }
  }
}
