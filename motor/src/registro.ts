// Tabelas do motor: quais módulos existem, quando cada rotina roda, qual módulo trata cada evento e
// quais rotas HTTP existem. Arquivo compartilhado: só task serial altera. As tasks preenchem os
// módulos dentro das próprias pastas, sem tocar aqui.
//
// Os módulos da fase A (`conversa`, `agenda`, `desfechos`, `webhooks`, `garantia`) já estão
// reservados abaixo, com rotina e eventos: o épico dono só preenche `motor/src/<nome>/index.ts`.
import type { NomeDoModulo, ProvedorDeAviso, TipoDeEvento } from '../../shared/contratos/eventos'
import { modulo as agenda } from './agenda'
import { modulo as alertas } from './alertas'
import { modulo as avisos } from './avisos'
import { modulo as campanha } from './campanha'
import { modulo as cobranca } from './cobranca'
import { modulo as conversa } from './conversa'
import { modulo as desfechos } from './desfechos'
import { modulo as email } from './email'
import { comEmailsDoVendedor } from './emails-do-vendedor'
import { modulo as garantia } from './garantia'
import { modulo as manutencao } from './manutencao'
import type { ModuloDoMotor } from './modulo'
import { modulo as passagem } from './passagem'
import { modulo as recuperacao } from './recuperacao'
import { modulo as saude } from './saude'
import { modulo as suporte } from './suporte'
import { modulo as triagem } from './triagem'
import { modulo as webhooks } from './webhooks'

export const MODULOS: Record<NomeDoModulo, ModuloDoMotor> = {
  campanha, // T20: agendador de envios
  avisos, // T21: avisos recebidos e resposta do bot
  passagem, // T22: passagem para o usuário e lembretes
  saude, // T30: monitor de saúde e queda do número
  manutencao, // T43: reserva, expurgo e retenção
  cobranca, // T40: cobrança recorrente
  // T47: avisos por e-mail ao cliente; antes do envio, põe na fila os e-mails do vendedor (dia 4 e
  // resumo semanal, #675), que não têm módulo próprio (a lista de módulos é contrato).
  email: comEmailsDoVendedor(email),
  recuperacao, // ofertas de desconto para quem não assinou
  alertas, // avisos ao fundador pelo Telegram
  suporte, // suporte ao vivo: atendente de IA, casos e avisos ao fundador no Telegram
  triagem, // nome para conversa e gênero, pela IA, das empresas que já estão na fila
  // Fase A (M0.4): reservados, vazios até o épico dono preencher.
  conversa, // E5: aprovação das 20 primeiras (RF29), assumir e devolver (RF70)
  agenda, // E6: lembretes (RF33) e no-show (RF34)
  desfechos, // E7: roleta e ficha (RF39, RF40)
  webhooks, // E8: webhook da conta (RF48)
  garantia, // E9: garantia do 1º mês (RF54)
}

export interface Rotina {
  modulo: NomeDoModulo
  /** Roda quando o minuto do dia (UTC) menos `deslocamento` é múltiplo de `aCadaMinutos`. */
  aCadaMinutos: number
  deslocamento: number
}

/**
 * Rotinas do agendador único (gatilho de um minuto), na ordem de execução. Os deslocamentos
 * espalham as rotinas mais raras para não caírem todas no mesmo minuto.
 */
export const ROTINAS: readonly Rotina[] = [
  { modulo: 'campanha', aCadaMinutos: 1, deslocamento: 0 },
  // Avisos gravados que nunca chegaram à fila (pedido do provedor cancelado no meio).
  { modulo: 'avisos', aCadaMinutos: 5, deslocamento: 0 },
  { modulo: 'passagem', aCadaMinutos: 5, deslocamento: 1 },
  { modulo: 'saude', aCadaMinutos: 5, deslocamento: 2 },
  { modulo: 'cobranca', aCadaMinutos: 60, deslocamento: 3 },
  // No minuto 11, longe da saúde (minutos 2, 7, 12...), que chega a levar minutos e vinha antes
  // dela na mesma execução: a manutenção começava atrasada e passava do orçamento de tempo.
  { modulo: 'manutencao', aCadaMinutos: 60, deslocamento: 11 },
  { modulo: 'recuperacao', aCadaMinutos: 5, deslocamento: 4 },
  // Nome das empresas da fila pela IA: até 40 por rodada, até zerar; depois não faz nada.
  { modulo: 'triagem', aCadaMinutos: 5, deslocamento: 4 },
  // Fase A (M0.4). Conversa: avisos de aprovação de 15 em 15 minutos (RF29). Agenda: lembretes e
  // no-show, que vencem no minuto (RF33, RF34). Desfechos: a roleta passa ao próximo depois de 72
  // horas (RF39). Webhooks: novas tentativas vencidas (RF48). Garantia: fim do mês e prazo de 7
  // dias (RF54), no minuto 23, longe da cobrança (3) e da manutenção (11).
  { modulo: 'conversa', aCadaMinutos: 1, deslocamento: 0 },
  { modulo: 'agenda', aCadaMinutos: 1, deslocamento: 0 },
  { modulo: 'desfechos', aCadaMinutos: 5, deslocamento: 3 },
  { modulo: 'webhooks', aCadaMinutos: 1, deslocamento: 0 },
  { modulo: 'garantia', aCadaMinutos: 60, deslocamento: 23 },
  // Depois das outras: os avisos que elas puseram na fila saem no mesmo minuto.
  { modulo: 'email', aCadaMinutos: 1, deslocamento: 0 },
  { modulo: 'alertas', aCadaMinutos: 1, deslocamento: 0 },
  // Por último: não pode atrasar e-mails e alertas.
  { modulo: 'suporte', aCadaMinutos: 1, deslocamento: 0 },
]

/**
 * Módulos que tratam cada tipo de evento da fila de avisos, na ordem em que são chamados. Um fato
 * com mais de um interessado (o desfecho criado, o resultado marcado) vai a todos eles na mesma
 * entrega. Se um falhar, a mensagem inteira volta para a fila e TODOS tratam de novo: por isso cada
 * tratamento aguenta repetição (regra de sempre da fila).
 */
export const EVENTOS: Record<TipoDeEvento, readonly [NomeDoModulo, ...NomeDoModulo[]]> = {
  'aviso.recebido': ['avisos'],
  'conversa.responder': ['avisos'],
  'passagem.pedida': ['passagem'],
  'passagem.devolvida': ['passagem'],
  'conexao.mudou': ['saude'],
  'cobranca.aviso': ['cobranca'],
  'suporte.responder': ['suporte'],
  'suporte.observar': ['suporte'],
  'suporte.respondido_no_painel': ['suporte'],
  // Fase A (M0.4)
  'desfecho.criado': ['desfechos', 'webhooks'],
  'desfecho.resultado_marcado': ['webhooks', 'garantia'],
  'desfecho.lembrete_devido': ['agenda'],
  'desfecho.no_show': ['agenda'],
  'aprovacao.pendente': ['conversa'],
  'aprovacao.respondida': ['conversa'],
  'conversa.assumida': ['conversa'],
  'conversa.devolvida': ['conversa'],
  'garantia.avaliar': ['garantia'],
  'webhook.entregar': ['webhooks'],
}

/**
 * Rotas HTTP do motor:
 *   GET  /saude                        sinal de vida; 503 com o agendador parado
 *   POST /avisos/<provedor>/<segredo>  avisos (webhooks) do provedor, entregues ao módulo abaixo
 * O segredo do caminho é específico de cada provedor. Qualquer outra rota responde 404.
 */
export const AVISOS_POR_PROVEDOR: Partial<Record<ProvedorDeAviso, NomeDoModulo>> = {
  whatsmiau: 'avisos',
  // Resultado da entrega dos e-mails (#165): supressão de quem devolve sempre.
  millionsend: 'email',
}

/** As rotinas que rodam no minuto agendado `agendadoPara` (em milissegundos). */
export function rotinasDoMinuto(
  agendadoPara: number,
  rotinas: readonly Rotina[] = ROTINAS,
): Rotina[] {
  const minutoDoDia = Math.floor(agendadoPara / 60_000) % 1440
  return rotinas.filter(
    (rotina) =>
      (((minutoDoDia - rotina.deslocamento) % rotina.aCadaMinutos) + rotina.aCadaMinutos) %
        rotina.aCadaMinutos ===
      0,
  )
}
