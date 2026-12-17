// Quando o bot pode iniciar a próxima mensagem, e com que atraso responde.
//
// Todo horário devolvido aqui é "não antes de" (`NaoAntesDe`): o agendador roda uma vez por minuto,
// perto do segundo 56, e envia no primeiro ciclo depois do horário. Por isso a janela é tratada
// como fechada no último minuto (margem de `MARGEM_NO_FIM_DA_JANELA_MS`).

import { MINUTO_MS, type Instante, type NaoAntesDe } from '../contratos/tempo'
import { sortearEntre, type Aleatorio } from './aleatorio'
import { horarioDeBrasilia, meiaNoiteDeBrasilia, meiaNoiteSeguinte } from './brasilia'
import { dentroDaJanela, proximaAberturaDaJanela, type JanelaDeEnvio } from './janela'
import { cabeNoLimite, type ContagemDoDia } from './rampa'

/** Motor e tela reproduzem os mesmos sorteios da conta no dia, inclusive depois de um reinício. */
export function agendaDaContaNoDia(
  contaId: string,
  agora: Instante,
  janela: JanelaDeEnvio,
  limite: number,
  sessaoNova: boolean,
  carenciaAte: Instante,
  distribuir = true,
): Instante[] {
  const { dia, diaDaSemana } = horarioDeBrasilia(agora)
  if (!janela.dias.includes(diaDaSemana)) return []
  let semente = 2166136261
  for (const letra of contaId + dia) semente = Math.imul(semente ^ letra.charCodeAt(0), 16777619)
  const sortear = () => {
    semente = (Math.imul(semente, 1664525) + 1013904223) >>> 0
    return semente / 4294967296
  }
  const meiaNoite = meiaNoiteDeBrasilia(agora)
  return montarAgendaDeAbordagens(
    Math.max(carenciaAte, meiaNoite + janela.inicioMinutos * MINUTO_MS),
    meiaNoite + janela.fimMinutos * MINUTO_MS,
    limite,
    sessaoNova,
    sortear,
    distribuir,
  )
}

/**
 * Agenda de abordagens de uma janela, com abertura e fechamento em ms. Todo horário fica antes de
 * `fechamento - MARGEM_NO_FIM_DA_JANELA_MS` (17:59 numa janela até 18:00): o próprio minuto da margem
 * já é fechado para o motor (`proximaAberturaDaJanela` com a margem), e uma abordagem marcada nele
 * ia para o dia seguinte.
 */
export function montarAgendaDeAbordagens(
  abertura: Instante,
  fechamento: Instante,
  limite: number,
  sessaoNova: boolean,
  aleatorio: Aleatorio,
  distribuir = true,
): Instante[] {
  const tetoPorHora = TETO_POR_HORA
  const bloco = sessaoNova ? 8 : 10
  const ultimoHorario = fechamento - MARGEM_NO_FIM_DA_JANELA_MS
  const horarios: Instante[] = []
  let horario = abertura
  while (horario < ultimoHorario && horarios.length < limite) {
    horarios.push(horario)
    const quantidade = horarios.length
    if (quantidade === limite) break
    const intervalo = sessaoNova ? sortearEntre(aleatorio, 8, 16) : sortearEntre(aleatorio, 6, 14)
    horario += intervalo * MINUTO_MS
    if (quantidade % bloco === 0) {
      const respiro = sessaoNova ? sortearEntre(aleatorio, 30, 60) : sortearEntre(aleatorio, 20, 40)
      horario += respiro * MINUTO_MS
    }
    const inicioDaHora = horarios[quantidade - tetoPorHora]
    if (inicioDaHora !== undefined) horario = Math.max(horario, inicioDaHora + 60 * MINUTO_MS)
  }
  // Distribui a folga entre os horários, preservando os intervalos e respiros mínimos sorteados.
  if (distribuir && horarios.length === limite && horarios.length > 1) {
    // Até um minuto antes do último horário: o último também fica fora do minuto fechado.
    const folga = ultimoHorario - MINUTO_MS - horarios[horarios.length - 1]!
    // A abertura pode ter segundos quebrados (carência): folga entre -1 minuto e 0 não recua ninguém.
    const minutosDeFolga = Math.max(0, Math.floor(folga / MINUTO_MS))
    return horarios.map(
      (t, i) => t + Math.floor((minutosDeFolga * i) / (horarios.length - 1)) * MINUTO_MS,
    )
  }
  return horarios
}

/**
 * Intervalo aleatório entre duas mensagens iniciadas: de 6 a 14 minutos, com no máximo 6 por hora e
 * um respiro de 20 a 40 minutos a cada 10 (decisão do fundador, 08/12/2026; era de 5 a 12, 8 por
 * hora e respiro de 15 a 30). Ainda cabem 40 numa janela de 9 horas. Os 3 primeiros dias da conexão
 * seguem mais lentos (`./inicio`).
 */
export const INTERVALO_MINIMO_MS = 6 * MINUTO_MS
export const INTERVALO_MAXIMO_MS = 14 * MINUTO_MS
/** Mensagens iniciadas em qualquer hora corrida, no começo da conexão e depois. */
export const TETO_POR_HORA = 6

/** Granularidade do sorteio dos intervalos e atrasos. */
const SEGUNDO_MS = 1000

/** Último minuto da janela não serve para agendar: o disparo pode sair até ~1 minuto depois. */
export const MARGEM_NO_FIM_DA_JANELA_MS = MINUTO_MS

/**
 * Ao jogar o envio para a abertura da janela (manhã seguinte, segunda-feira), soma-se um atraso
 * aleatório de 0 até este valor, para não sair sempre no minuto exato da abertura.
 */
export const ATRASO_MAXIMO_NA_ABERTURA_MS = INTERVALO_MAXIMO_MS - INTERVALO_MINIMO_MS

/** Atraso curto e aleatório da resposta do bot a quem já conversa, em segundos. */
export const ATRASO_MINIMO_DA_RESPOSTA_S = 15
export const ATRASO_MAXIMO_DA_RESPOSTA_S = 45

/** Faixa do intervalo sorteado entre duas mensagens iniciadas. */
export interface FaixaDoIntervalo {
  minimoMs: number
  maximoMs: number
}

/** Faixa de sempre: de 6 a 14 minutos. O começo da conexão usa faixas maiores (`./inicio`). */
export const INTERVALO_PADRAO: FaixaDoIntervalo = {
  minimoMs: INTERVALO_MINIMO_MS,
  maximoMs: INTERVALO_MAXIMO_MS,
}

/** Intervalo sorteado na faixa (padrão: de 6 a 14 minutos), com precisão de segundos. */
export function sortearIntervalo(
  aleatorio: Aleatorio,
  faixa: FaixaDoIntervalo = INTERVALO_PADRAO,
): number {
  return (
    sortearEntre(aleatorio, faixa.minimoMs / SEGUNDO_MS, faixa.maximoMs / SEGUNDO_MS) * SEGUNDO_MS
  )
}

/** Atraso da resposta do bot, em segundos (para `delaySeconds` da fila de avisos). */
export function atrasoDaResposta(aleatorio: Aleatorio): number {
  return sortearEntre(aleatorio, ATRASO_MINIMO_DA_RESPOSTA_S, ATRASO_MAXIMO_DA_RESPOSTA_S)
}

export interface EntradaDoProximoEnvio {
  agora: Instante
  /** Última mensagem iniciada (`ultimo_envio_em` do estado de envio). `null` = nunca enviou. */
  ultimoEnvioEm: Instante | null
  janela: JanelaDeEnvio
  /** Limite do dia (`limiteDoDia`). */
  limite: number
  contagem: ContagemDoDia
  aleatorio: Aleatorio
  /** Faixa do intervalo sorteado. Padrão: de 6 a 14 minutos. */
  intervalo?: FaixaDoIntervalo
  /** Trava do começo da conexão (`ritmoDaConexao`): nada antes disto. */
  naoAntesDe?: Instante | null
}

/**
 * Próximo horário ("não antes de") em que o bot pode iniciar uma mensagem: pelo menos um
 * intervalo aleatório (de 6 a 14 minutos, ou a faixa dada) depois da última e nunca antes da
 * trava do começo da conexão, dentro da janela e com espaço no limite
 * daquele dia. Se o limite do dia acabou, vai para a próxima abertura da janela em outro dia.
 *
 * Na hora do envio, confira de novo com `podeIniciarAgora`: o agendador pode atrasar.
 */
export function proximoEnvio(entrada: EntradaDoProximoEnvio): NaoAntesDe {
  const { agora, ultimoEnvioEm, janela, limite, contagem, aleatorio } = entrada
  if (!Number.isInteger(limite) || limite < 1) {
    throw new RangeError('Limite diário precisa ser um inteiro maior que zero.')
  }

  const intervalo = sortearIntervalo(aleatorio, entrada.intervalo)
  const depoisDoIntervalo =
    ultimoEnvioEm === null ? agora : Math.max(agora, ultimoEnvioEm + intervalo)
  const trava = entrada.naoAntesDe ?? null
  // A trava do começo da conexão é um horário fixo: o atraso sorteado entra antes de conferir a
  // janela, para não cair depois do fim dela.
  const base =
    trava !== null && trava > depoisDoIntervalo
      ? trava + sortearEntre(aleatorio, 0, ATRASO_MAXIMO_NA_ABERTURA_MS / SEGUNDO_MS) * SEGUNDO_MS
      : depoisDoIntervalo

  let candidato = proximaAberturaDaJanela(janela, base, MARGEM_NO_FIM_DA_JANELA_MS)
  if (!cabeNoLimite(contagem, limite, candidato)) {
    candidato = proximaAberturaDaJanela(
      janela,
      meiaNoiteSeguinte(candidato),
      MARGEM_NO_FIM_DA_JANELA_MS,
    )
  }
  if (candidato !== base) {
    // caiu numa abertura de janela: espalha o primeiro envio
    candidato += sortearEntre(aleatorio, 0, ATRASO_MAXIMO_NA_ABERTURA_MS / SEGUNDO_MS) * SEGUNDO_MS
  }
  return candidato
}

/** Pode iniciar uma mensagem agora? Dentro da janela e com espaço no limite de hoje. */
export function podeIniciarAgora(entrada: {
  agora: Instante
  janela: JanelaDeEnvio
  limite: number
  contagem: ContagemDoDia
}): boolean {
  const { agora, janela, limite, contagem } = entrada
  return dentroDaJanela(janela, agora) && cabeNoLimite(contagem, limite, agora)
}
