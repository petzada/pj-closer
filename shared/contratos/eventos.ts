// Eventos do motor. São as mensagens da fila de avisos da Cloudflare (Queues, `pj-closer-avisos`):
// tanto o motor quanto a interface publicam, e só o motor consome. Cada tipo tem um módulo dono em
// `motor/src/registro.ts`.
//
// A entrega é "pelo menos uma vez" e pode vir fora de ordem: todo tratamento precisa aguentar o
// mesmo evento duas vezes. Para responder com atraso, publique com `delaySeconds`.
import type { IdConta } from './conta'
import type { MotivoDaPassagem } from './funil'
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
] as const
export type NomeDoModulo = (typeof MODULOS_DO_MOTOR)[number]

export const PROVEDORES_DE_AVISO = ['whatsmiau', 'abacatepay', 'woovi', 'millionsend'] as const
/** Quem pode mandar avisos (webhooks) para a plataforma. */
export type ProvedorDeAviso = (typeof PROVEDORES_DE_AVISO)[number]

export const ESTADOS_DO_AVISO = ['recebido', 'processado', 'ignorado', 'falhou'] as const
export type EstadoDoAviso = (typeof ESTADOS_DO_AVISO)[number]
