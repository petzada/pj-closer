// Eventos do motor. São as mensagens da fila de avisos da Cloudflare (Queues, `pj-closer-avisos`):
// tanto o motor quanto a interface publicam, e só o motor consome. Cada tipo tem um módulo dono em
// `motor/src/registro.ts`.
//
// A entrega é "pelo menos uma vez" e pode vir fora de ordem: todo tratamento precisa aguentar o
// mesmo evento duas vezes. Para responder com atraso, publique com `delaySeconds`.
//
// Os eventos da fase A (M0.4) levam os identificadores e, no máximo, um resumo do fato: quem trata
// relê o estado no banco e decide a partir dele, não do que veio no evento. Assim a repetição e a
// ordem trocada não mudam o resultado. Cada um diz, no próprio comentário, quem trata e como
// aguenta a repetição.
import type { IdConta } from './conta'
import type { DecisaoDaAprovacao, OrigemDoAssumir } from './conversa'
import type { LembreteDaReuniao, TentativaDeNoShow } from './desfecho'
import type { MotivoDaPassagem } from './funil'
import type { MotivoDaAvaliacaoDaGarantia } from './garantia'
import type { Instante } from './tempo'
import type { IdUsuarioDaConta } from './usuarios-da-conta'
import type { EstadoNoProvedor } from './whatsapp'

export type EventoDoMotor =
  /** Um aviso do provedor de WhatsApp foi gravado em `avisos_recebidos` e espera processamento. */
  | { tipo: 'aviso.recebido'; avisoId: string }
  /** Hora de o bot decidir e responder a conversa (publicado com atraso curto e aleatório). */
  | { tipo: 'conversa.responder'; contaId: IdConta; conversaId: string; mensagemId: string }
  /** O agente decidiu passar a conversa para o usuário. */
  | {
      tipo: 'passagem.pedida'
      contaId: IdConta
      conversaId: string
      motivo: MotivoDaPassagem
      resumo: string
    }
  /** O usuário devolveu a conversa ao bot. */
  | { tipo: 'passagem.devolvida'; contaId: IdConta; conversaId: string }
  /** O provedor avisou que a conexão mudou de estado (queda, reconexão). */
  | {
      tipo: 'conexao.mudou'
      contaId: IdConta
      conexaoId: string
      estado: EstadoNoProvedor
      motivo: string | null
    }
  /** Um aviso de provedor de pagamento foi gravado em `avisos_recebidos` e espera processamento. */
  | { tipo: 'cobranca.aviso'; avisoId: string }
  /** O cliente escreveu no chat de suporte: o atendente de IA responde (ou repassa ao fundador). */
  | { tipo: 'suporte.responder'; contaId: IdConta; conversaId: string; mensagemId: string }
  /**
   * Conferir as tarefas do caso no agentes.chat (card de pergunta esperando ou respondido).
   * Publicado com atraso curto e repetido enquanto o caso espera o fundador.
   */
  | { tipo: 'suporte.observar'; contaId: IdConta; conversaId: string; vez: number }
  /**
   * O fundador respondeu (ou encerrou) pelo painel do /admin um caso que esperava por ele: o motor
   * avisa o agente do agentes.chat que não precisa mais responder. Só o motor tem os segredos.
   */
  | { tipo: 'suporte.respondido_no_painel'; contaId: IdConta; conversaId: string; caso: string }

  // ---------------------------------------------------------------------------------------------
  // Fase A (M0.4)
  // ---------------------------------------------------------------------------------------------

  /**
   * O agente marcou uma reunião (RF32): o desfecho já está gravado (`MarcadorDeReuniao`, E6). Trata:
   * `desfechos` (E7: ficha ao responsável, RF40) e `webhooks` (E8: entrega `desfecho_criado`,
   * RF48). Repetição: a ficha só sai com `fichaEnviadaEm` vazio; a entrega do webhook tem chave
   * única (`chaveDaEntregaDeWebhook` em `./webhook`).
   */
  | { tipo: 'desfecho.criado'; contaId: IdConta; desfechoId: string }
  /**
   * O responsável marcou o resultado da reunião (RF41, RF75), já gravado no desfecho
   * (`RegistroDoResultado`, `./desfecho`). Trata: `webhooks` (E8: `resultado_marcado`) e
   * `garantia` (E9: reunião boa conta na garantia, RF54). Os dois releem o desfecho no banco;
   * `resultadoEm` só identifica qual marcação foi. Repetição: a chave da entrega usa o
   * `resultadoEm` relido do banco (`chaveDaEntregaDeWebhook`); a garantia recalcula a partir dos
   * desfechos, não soma.
   */
  | {
      tipo: 'desfecho.resultado_marcado'
      contaId: IdConta
      desfechoId: string
      resultadoEm: Instante
    }
  /**
   * Hora de um lembrete da reunião (RF33), publicado pela rotina da agenda. Trata: `agenda` (E6).
   * Repetição: o lembrete só sai com `lembrete24hEm`/`lembrete1hEm` vazio, e não sai com o desfecho
   * fora de `marcado`/`confirmado`.
   */
  | {
      tipo: 'desfecho.lembrete_devido'
      contaId: IdConta
      desfechoId: string
      lembrete: LembreteDaReuniao
    }
  /**
   * O lead não apareceu (RF34): `tentativa` 1 de 5 a 10 minutos depois, 2 em 48 horas. Trata:
   * `agenda` (E6: oferece 2 novos horários). Repetição: só envia se `tentativasDeNoShow` ainda é
   * menor que `tentativa`.
   */
  | { tipo: 'desfecho.no_show'; contaId: IdConta; desfechoId: string; tentativa: TentativaDeNoShow }
  /**
   * Uma resposta do agente entrou na fila de aprovação (RF29). Trata: `conversa` (E5: manda ao
   * gestor no WhatsApp; os avisos de 15 em 15 minutos são da rotina). Repetição: só avisa se a
   * aprovação segue `pendente` e `avisos` é zero.
   */
  | { tipo: 'aprovacao.pendente'; contaId: IdConta; aprovacaoId: string }
  /**
   * O gestor decidiu (RF29), já gravado. Trata: `conversa` (E5: envia o texto final ou descarta).
   * Repetição: o envio passa pela chave da mensagem; aprovação fora de `aprovada`/`editada` não
   * envia.
   */
  | {
      tipo: 'aprovacao.respondida'
      contaId: IdConta
      aprovacaoId: string
      decisao: DecisaoDaAprovacao
    }
  /**
   * Alguém assumiu a conversa com um toque (RF70): o agente para nela até a devolução. Trata:
   * `conversa` (E5). Repetição: assumir o que já está assumido não faz nada.
   */
  | {
      tipo: 'conversa.assumida'
      contaId: IdConta
      conversaId: string
      usuarioId: IdUsuarioDaConta
      origem: OrigemDoAssumir
    }
  /**
   * A conversa assumida pelo RF70 voltou ao agente. Trata: `conversa` (E5). Repetição: devolver o
   * que não está assumido não faz nada. (A passagem herdada, pedida pelo agente, segue com
   * `passagem.devolvida`.)
   */
  | {
      tipo: 'conversa.devolvida'
      contaId: IdConta
      conversaId: string
      usuarioId: IdUsuarioDaConta
    }
  /**
   * Reavaliar a garantia da conta (RF54): depois de um resultado ou no fim do mês. Trata:
   * `garantia` (E9), que acha a garantia pela conta (uma por conta). Repetição: recalcula do zero a
   * partir do banco e regrava o retrato.
   */
  | { tipo: 'garantia.avaliar'; contaId: IdConta; motivo: MotivoDaAvaliacaoDaGarantia }
  /**
   * Tentar uma entrega de webhook (RF48), na hora ou com `delaySeconds` na nova tentativa. Trata:
   * `webhooks` (E8). Repetição: entrega fora de `pendente`, ou com `proximaTentativaEm` no futuro,
   * não é tentada; o cliente recebe a chave idempotente no cabeçalho.
   */
  | { tipo: 'webhook.entregar'; contaId: IdConta; entregaId: string }

export type TipoDeEvento = EventoDoMotor['tipo']

export type EventoDoTipo<T extends TipoDeEvento> = Extract<EventoDoMotor, { tipo: T }>

export const NOME_DA_FILA_DE_AVISOS = 'pj-closer-avisos'

export const MODULOS_DO_MOTOR = [
  'campanha',
  'avisos',
  'passagem',
  'saude',
  'manutencao',
  'cobranca',
  'email',
  'recuperacao',
  'alertas',
  'suporte',
  'triagem',
  // Fase A (M0.4): reservados, vazios até o épico dono preencher `motor/src/<nome>/index.ts`.
  'conversa', // E5
  'agenda', // E6
  'desfechos', // E7
  'webhooks', // E8
  'garantia', // E9
] as const
export type NomeDoModulo = (typeof MODULOS_DO_MOTOR)[number]

export const PROVEDORES_DE_AVISO = ['whatsmiau', 'abacatepay', 'woovi', 'millionsend'] as const
/** Quem pode mandar avisos (webhooks) para a plataforma. */
export type ProvedorDeAviso = (typeof PROVEDORES_DE_AVISO)[number]

export const ESTADOS_DO_AVISO = ['recebido', 'processado', 'ignorado', 'falhou'] as const
export type EstadoDoAviso = (typeof ESTADOS_DO_AVISO)[number]
