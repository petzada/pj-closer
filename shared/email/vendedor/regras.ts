// Regras puras dos dois e-mails do vendedor (issue #675, decisões do fundador de 15/12/2026):
//
// - **Vendedor parado (dia 4):** por volta do 4º dia da assinatura, a conta sem nenhuma empresa
//   interessada e com o vendedor parado (WhatsApp desconectado, fila vazia ou nada enviado há 48 h)
//   recebe um e-mail só, dizendo o que está parado e como resolver.
// - **Resumo semanal:** toda segunda, quantas empresas foram abordadas, quantas responderam, quantas
//   se interessaram e o estado da fila, com o próximo passo quando há algo a fazer.
//
// Os dois saem só em dia útil, das 9h às 18h de Brasília, e nunca no mesmo dia de outro e-mail do
// PJ Closer para a conta (fora os avisos de conversa): ver `PAUSA_ENTRE_EMAILS_MS`.
import { DIA_MS, HORA_MS, type Instante } from '../../contratos/tempo'
import type { EstadoDaConexao } from '../../contratos/whatsapp'
import type { IdVendedor } from '../../contratos/vendedor'
import {
  diaEmBrasilia,
  horarioDeBrasilia,
  meiaNoiteDeBrasilia,
  meiaNoiteSeguinte,
} from '../../regras/brasilia'

// ---------------------------------------------------------------------------------------------
// Horário e convivência com os outros e-mails
// ---------------------------------------------------------------------------------------------

/** Dias úteis (1 = segunda ... 5 = sexta) e horário comercial de Brasília, em minutos do dia. */
const DIAS_UTEIS = new Set([1, 2, 3, 4, 5])
const INICIO_DO_EXPEDIENTE_MIN = 9 * 60
const FIM_DO_EXPEDIENTE_MIN = 18 * 60

/** Segunda a sexta, das 9h às 18h de Brasília. */
export function emHorarioComercial(agora: Instante): boolean {
  const { diaDaSemana, minutosDoDia } = horarioDeBrasilia(agora)
  return (
    DIAS_UTEIS.has(diaDaSemana) &&
    minutosDoDia >= INICIO_DO_EXPEDIENTE_MIN &&
    minutosDoDia < FIM_DO_EXPEDIENTE_MIN
  )
}

/**
 * Outro e-mail do PJ Closer para a conta (qualquer tipo, fora os avisos de conversa) entrou na fila
 * ou saiu há menos que isto: o e-mail do vendedor espera a próxima passada. É o que impede dois
 * e-mails dizendo a mesma coisa no mesmo dia (aviso de fila acabando, ativação, progresso).
 */
export const PAUSA_ENTRE_EMAILS_MS = 24 * HORA_MS

/** Tipos que não seguram o e-mail do vendedor: os avisos de conversa (passagem). */
export const TIPOS_QUE_NAO_SEGURAM = ['passagem'] as const

// ---------------------------------------------------------------------------------------------
// Situação de cada vendedor
// ---------------------------------------------------------------------------------------------

/** O que faz um vendedor estar parado, do que mais bloqueia ao que menos bloqueia. */
export type MotivoDoVendedorParado =
  /** O número não está conectado (nunca conectou, caiu ou está esperando o QR code). */
  | 'desconectado'
  /** O WhatsApp bloqueou o número: precisa de outro. */
  | 'bloqueado'
  /**
   * Nenhuma empresa esperando a primeira mensagem nas campanhas ativas, nem nas pausadas (com
   * empresas esperando em campanha pausada, a pausa foi escolha do cliente: não é parada).
   */
  | 'fila_vazia'
  /** Os envios estão pausados (pela pessoa ou pela proteção do número). */
  | 'pausado'
  /** Conectado, com fila e sem pausa, e nada saiu há 48 h. */
  | 'sem_envio'

/** Tempo sem nenhuma mensagem iniciada para o vendedor contar como parado. */
export const SEM_ENVIO_PARA_PARADO_MS = 48 * HORA_MS

export interface SituacaoDoVendedor {
  vendedorId: IdVendedor
  /** Nome que a pessoa vê no seletor ("Meu vendedor", "Sites e sistemas"). */
  nome: string
  /** Estado da conexão viva; `null` sem conexão. */
  conexao: EstadoDaConexao | null
  /** Quando a conexão viva conectou. `null`: nunca. */
  conectadaEm: Instante | null
  pausado: boolean
  /** Abordagens pendentes nas campanhas ativas. */
  naFila: number
  /** Abordagens pendentes nas campanhas que o cliente pausou. */
  naFilaPausada: number
  /** Última mensagem iniciada pelo vendedor (abordagem ou retomada). */
  ultimoEnvioEm: Instante | null
  /** Dias da semana em que ele envia (`vendedores.janela_dias`: 1 = segunda ... 6 = sábado). */
  diasDeEnvio: readonly number[]
}

/** Tempo entre dois instantes, contando só os dias da semana em `dias`. */
function tempoNosDiasDeEnvio(de: Instante, ate: Instante, dias: readonly number[]): number {
  let total = 0
  let inicio = de
  while (inicio < ate) {
    const fim = Math.min(ate, meiaNoiteSeguinte(inicio))
    if (dias.includes(horarioDeBrasilia(inicio).diaDaSemana)) total += fim - inicio
    inicio = fim
  }
  return total
}

/**
 * Por que o vendedor está parado agora, ou `null` se está enviando. A pausa e a falta de envio só
 * contam depois de 48 h sem mensagem (uma pausa de proteção costuma durar horas), contadas do
 * último envio, da conexão ou de `desde` (o primeiro pagamento), o que vier depois. Sem pausa, as
 * 48 h contam só os dias em que ele envia: na segunda de manhã, quem enviou na sexta não parou.
 */
export function motivoDoVendedorParado(
  s: SituacaoDoVendedor,
  desde: Instante,
  agora: Instante,
): MotivoDoVendedorParado | null {
  if (s.conexao === 'banida') return 'bloqueado'
  if (s.conexao !== 'conectada') return 'desconectado'
  // Fila só nas campanhas pausadas: a pausa foi escolha do cliente, não é parada.
  if (s.naFila === 0) return s.naFilaPausada > 0 ? null : 'fila_vazia'
  const ultimoMovimento = Math.max(desde, s.conectadaEm ?? 0, s.ultimoEnvioEm ?? 0)
  if (agora - ultimoMovimento < SEM_ENVIO_PARA_PARADO_MS) return null
  if (s.pausado) return 'pausado'
  return tempoNosDiasDeEnvio(ultimoMovimento, agora, s.diasDeEnvio) >= SEM_ENVIO_PARA_PARADO_MS
    ? 'sem_envio'
    : null
}

/**
 * O que o resumo aponta no vendedor: os motivos de parada, mais as campanhas que o cliente pausou
 * com empresas esperando (no lugar da fila vazia; não é parada, é lembrete).
 */
export type BloqueioNoResumo = MotivoDoVendedorParado | 'campanhas_pausadas'

/** O que está segurando o vendedor no resumo: o mesmo, mas a pausa conta na hora. */
export function bloqueioNoResumo(s: SituacaoDoVendedor): BloqueioNoResumo | null {
  if (s.conexao === 'banida') return 'bloqueado'
  if (s.conexao !== 'conectada') return 'desconectado'
  if (s.pausado) return 'pausado'
  if (s.naFila === 0) return s.naFilaPausada > 0 ? 'campanhas_pausadas' : 'fila_vazia'
  return null
}

const ORDEM_DOS_MOTIVOS: readonly BloqueioNoResumo[] = [
  'desconectado',
  'bloqueado',
  'fila_vazia',
  'campanhas_pausadas',
  'pausado',
  'sem_envio',
]

/** Ordena os parados do que mais bloqueia ao que menos (o primeiro vira o botão do e-mail). */
export function porGravidade<T extends { motivo: BloqueioNoResumo }>(itens: T[]): T[] {
  return [...itens].sort(
    (a, b) => ORDEM_DOS_MOTIVOS.indexOf(a.motivo) - ORDEM_DOS_MOTIVOS.indexOf(b.motivo),
  )
}

// ---------------------------------------------------------------------------------------------
// E-mail do vendedor parado (dia 4)
// ---------------------------------------------------------------------------------------------

/** Uma vez por conta, para sempre. */
export const CHAVE_DO_EMAIL_DO_VENDEDOR_PARADO = 'vendedor_parado'

/** A vez do e-mail: do 4º dia (3 dias completos) até o fim do 6º dia, contados do 1º pagamento. */
export const VEZ_DO_VENDEDOR_PARADO_DESDE_MS = 3 * DIA_MS
export const VEZ_DO_VENDEDOR_PARADO_ATE_MS = 6 * DIA_MS
/**
 * Na hora do envio, o e-mail que ficou na fila (nova tentativa do provedor) ainda vale até o fim da
 * primeira semana; depois disso é descartado.
 */
export const VALIDADE_DO_VENDEDOR_PARADO_MS = 7 * DIA_MS

/**
 * É a vez do e-mail do vendedor parado? Entre o 4º e o 6º dia do primeiro pagamento. A janela de
 * 3 dias cobre um fim de semana inteiro (o e-mail só sai em dia útil). Conta que pagou antes disso
 * nunca recebe: o primeiro deploy não manda nada para as contas antigas.
 */
export function vezDoVendedorParado(primeiroPagoEm: Instante, agora: Instante): boolean {
  const passado = agora - primeiroPagoEm
  return passado >= VEZ_DO_VENDEDOR_PARADO_DESDE_MS && passado < VEZ_DO_VENDEDOR_PARADO_ATE_MS
}

// ---------------------------------------------------------------------------------------------
// Resumo semanal
// ---------------------------------------------------------------------------------------------

/**
 * Primeira segunda-feira com resumo (AAAA-MM-DD, Brasília). Antes dela nada sai: o deploy no meio
 * da semana não manda o resumo de uma vez para toda a base no dia em que entra no ar.
 */
export const PRIMEIRO_RESUMO_NA_SEGUNDA = '2026-12-21'

/** Contas por passada do resumo: com uma passada a cada 10 minutos, até 120 por hora. */
export const RESUMOS_POR_PASSADA = 20

export interface SemanaDoResumo {
  /** A segunda-feira do envio (AAAA-MM-DD, Brasília): entra na chave. */
  segunda: string
  /** Começo da semana resumida: a segunda anterior, 0h de Brasília. */
  de: Instante
  /** Fim da semana resumida (exclusivo): a segunda do envio, 0h de Brasília. */
  ate: Instante
}

/** A semana que o resumo de `agora` cobre: de segunda a domingo da semana anterior. */
export function semanaDoResumo(agora: Instante): SemanaDoResumo {
  const { diaDaSemana } = horarioDeBrasilia(agora)
  const diasDesdeASegunda = (diaDaSemana + 6) % 7
  const ate = meiaNoiteDeBrasilia(agora) - diasDesdeASegunda * DIA_MS
  return { segunda: diaEmBrasilia(ate), de: ate - 7 * DIA_MS, ate }
}

export function chaveDoResumoSemanal(segunda: string): string {
  return `resumo_semanal:${segunda}`
}

/** A segunda de uma chave do resumo, ou `null` se a chave não é de resumo. */
export function segundaDaChave(chave: string | null | undefined): string | null {
  const achado = /^resumo_semanal:(\d{4}-\d{2}-\d{2})$/.exec(chave ?? '')
  return achado ? achado[1] : null
}

/** A semana de uma segunda (AAAA-MM-DD). */
export function semanaDaSegunda(segunda: string): SemanaDoResumo {
  // 0h de Brasília da segunda = 3h UTC.
  const ate = Date.parse(`${segunda}T03:00:00.000Z`)
  return { segunda, de: ate - 7 * DIA_MS, ate }
}

/**
 * É a vez do resumo? Segunda ou terça (a terça pega quem ficou para trás: outro e-mail no mesmo
 * dia, falha do provedor, base maior que as passadas da segunda), em horário comercial, a partir de
 * `PRIMEIRO_RESUMO_NA_SEGUNDA`.
 */
export function vezDoResumo(agora: Instante): SemanaDoResumo | null {
  if (!emHorarioComercial(agora)) return null
  const { diaDaSemana } = horarioDeBrasilia(agora)
  if (diaDaSemana !== 1 && diaDaSemana !== 2) return null
  const semana = semanaDoResumo(agora)
  return semana.segunda >= PRIMEIRO_RESUMO_NA_SEGUNDA ? semana : null
}

/** O resumo da semana ainda vale na hora do envio: até o fim da quarta-feira da semana dele. */
export function resumoAindaVale(semana: SemanaDoResumo, agora: Instante): boolean {
  return agora >= semana.ate && agora < semana.ate + 3 * DIA_MS
}

/** Números de um vendedor na semana. */
export interface NumerosDaSemana {
  abordadas: number
  responderam: number
  interessadas: number
}

export function somarNumeros(lista: readonly NumerosDaSemana[]): NumerosDaSemana {
  return lista.reduce(
    (total, n) => ({
      abordadas: total.abordadas + n.abordadas,
      responderam: total.responderam + n.responderam,
      interessadas: total.interessadas + n.interessadas,
    }),
    { abordadas: 0, responderam: 0, interessadas: 0 },
  )
}

/** O próximo passo do resumo, do mais urgente ao menos. `nada`: tudo andando. */
export type ProximoPasso =
  | {
      tipo: 'desconectado' | 'bloqueado' | 'pausado' | 'fila_vazia' | 'campanhas_pausadas'
      vendedor: SituacaoDoVendedor
    }
  | { tipo: 'esperando_resposta'; conversas: number }
  | { tipo: 'nada' }

/**
 * Número desconectado ou bloqueado e envio pausado vêm antes das conversas esperando resposta (sem
 * eles nada anda); a fila vazia e as campanhas pausadas pelo cliente vêm depois (as conversas
 * abertas são o que pode virar venda).
 */
export function proximoPasso(
  vendedores: readonly SituacaoDoVendedor[],
  esperandoResposta: number,
): ProximoPasso {
  const bloqueios = vendedores
    .map((vendedor) => ({ vendedor, motivo: bloqueioNoResumo(vendedor) }))
    .filter(
      (b): b is { vendedor: SituacaoDoVendedor; motivo: BloqueioNoResumo } => b.motivo !== null,
    )
  const primeiro = (tipos: BloqueioNoResumo[]) =>
    porGravidade(bloqueios).find((b) => tipos.includes(b.motivo))
  const urgente = primeiro(['desconectado', 'bloqueado', 'pausado'])
  if (urgente) {
    return {
      tipo: urgente.motivo as 'desconectado' | 'bloqueado' | 'pausado',
      vendedor: urgente.vendedor,
    }
  }
  if (esperandoResposta > 0) return { tipo: 'esperando_resposta', conversas: esperandoResposta }
  const semFila = primeiro(['fila_vazia', 'campanhas_pausadas'])
  if (semFila) {
    return {
      tipo: semFila.motivo as 'fila_vazia' | 'campanhas_pausadas',
      vendedor: semFila.vendedor,
    }
  }
  return { tipo: 'nada' }
}
