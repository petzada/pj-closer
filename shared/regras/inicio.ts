// Começo de um número no PJ Closer: carência depois de conectar e intervalo maior nos primeiros dias.
//
// Origem (issue #116): o único bloqueio do WhatsApp (erro 463) registrado até 24/11/2026 foi num
// número que o cliente já usava no celular, mas que o PJ Closer tinha acabado de ligar como aparelho
// conectado: a primeira abordagem saiu 2 min 23 s depois de conectar, a sessão caiu 3 minutos
// depois e a segunda abordagem, 19 minutos depois da primeira, voltou com o erro 463. Aquecer o
// número no celular não aquece a sessão nova do aparelho conectado. Por isso o ritmo é da sessão da
// CONEXÃO, e não só da rampa da conta. A sessão começa na primeira vez que a conexão abriu
// (`conexoes.conectada_em`, gravado uma vez só) ou no último número NOVO lido nela (evento
// `reconexao` com `numeroNovo`). Limitação conhecida: reler o QR code do MESMO número na mesma
// conexão não recomeça a sessão.
//
// O começo da conexão não mexe no limite do dia: vale o limite por saúde da conta (30 no começo,
// até 40), o mesmo que as telas e a página pública mostram.

import { DIA_MS, HORA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'
import { INTERVALO_PADRAO, type FaixaDoIntervalo } from './agenda'
import type { MensagemDoBot } from './rampa'

/** Espera entre o começo da sessão e a primeira mensagem iniciada nela. */
export const CARENCIA_DA_CONEXAO_NOVA_MS = HORA_MS

/** Período inicial: os 3 primeiros dias contados da primeira abordagem da conexão. */
export const DURACAO_DO_PERIODO_INICIAL_MS = 3 * DIA_MS
/**
 * Intervalo entre mensagens iniciadas no período inicial: de 8 a 16 minutos (no máximo 6 por
 * hora). Com 30 abordagens, a média de 12 minutos mais os respiros dá cerca de 8 horas.
 */
export const INTERVALO_MINIMO_NO_PERIODO_INICIAL_MS = 8 * MINUTO_MS
export const INTERVALO_MAXIMO_NO_PERIODO_INICIAL_MS = 16 * MINUTO_MS

/** O que se sabe do começo da conexão viva. */
export interface InicioDaConexao {
  /** Começo da sessão: primeira vez que a conexão abriu ou último número novo lido nela. */
  inicioDaSessao: Instante
  /** Primeira abordagem enviada nesta sessão (eventos de saúde). `null` = nunca enviou. */
  primeiraAbordagemEm: Instante | null
}

/**
 * `primeiro_dia` não existe mais (#156 o separava do período inicial); eventos de saúde antigos
 * ainda podem trazê-lo no detalhe.
 */
export type PeriodoDaConexao = 'carencia' | 'periodo_inicial' | 'normal'

export interface RitmoDaConexao {
  periodo: PeriodoDaConexao
  /** Nenhuma mensagem iniciada antes disto (carência). `null` = sem trava. */
  naoAntesDe: Instante | null
  /** Faixa do intervalo entre mensagens iniciadas; o mínimo é conferido na hora do envio. */
  intervalo: FaixaDoIntervalo
}

const INTERVALO_NO_PERIODO_INICIAL: FaixaDoIntervalo = {
  minimoMs: INTERVALO_MINIMO_NO_PERIODO_INICIAL_MS,
  maximoMs: INTERVALO_MAXIMO_NO_PERIODO_INICIAL_MS,
}

/**
 * Ritmo da conexão em `agora`:
 * - nunca enviou: espera `CARENCIA_DA_CONEXAO_NOVA_MS` desde que abriu;
 * - até 3 dias depois da primeira abordagem: intervalo de 8 a 16 min;
 * - depois: o intervalo de sempre (6 a 14 min).
 * O limite do dia é sempre o da rampa da conta.
 *
 * Na hora do envio a trava (`naoAntesDe`) e o intervalo mínimo são conferidos sem sorteio; o
 * sorteio entra só no horário agendado (`proximoEnvio`).
 */
export function ritmoDaConexao(inicio: InicioDaConexao, agora: Instante): RitmoDaConexao {
  const { inicioDaSessao, primeiraAbordagemEm } = inicio
  if (primeiraAbordagemEm === null) {
    const fim = inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS
    const emCarencia = agora < fim
    return {
      periodo: emCarencia ? 'carencia' : 'periodo_inicial',
      naoAntesDe: emCarencia ? fim : null,
      intervalo: INTERVALO_NO_PERIODO_INICIAL,
    }
  }
  if (agora < primeiraAbordagemEm + DURACAO_DO_PERIODO_INICIAL_MS) {
    return { periodo: 'periodo_inicial', naoAntesDe: null, intervalo: INTERVALO_NO_PERIODO_INICIAL }
  }
  return { periodo: 'normal', naoAntesDe: null, intervalo: INTERVALO_PADRAO }
}

/** O começo da conexão depois de ela enviar uma mensagem em `instante`. Só a abordagem conta. */
export function registrarNoInicio(
  inicio: InicioDaConexao,
  tipo: MensagemDoBot,
  instante: Instante,
): InicioDaConexao {
  if (tipo !== 'abordagem' || inicio.primeiraAbordagemEm !== null) return inicio
  return { ...inicio, primeiraAbordagemEm: instante }
}
