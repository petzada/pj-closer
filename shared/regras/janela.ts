// Janela de envio: quando o bot pode iniciar mensagens (abordagens e retomadas).
// Respostas a quem já conversa não dependem da janela.

import { DIA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'
import { horarioDeBrasilia, meiaNoiteDeBrasilia } from './brasilia'

/** Formato de `vendedores.janela_*`. Dias: 1 = segunda ... 6 = sábado. Minutos desde a meia-noite. */
export interface JanelaDeEnvio {
  dias: readonly number[]
  inicioMinutos: number
  fimMinutos: number
}

/** Limites configuráveis: de segunda a sábado, entre 8h e 20h. Domingo nunca. */
export const DIAS_PERMITIDOS = [1, 2, 3, 4, 5, 6] as const
export const INICIO_MAIS_CEDO_MINUTOS = 8 * 60
export const FIM_MAIS_TARDE_MINUTOS = 20 * 60
/** Menor janela aceita, para caber ao menos alguns envios com o intervalo aleatório. */
export const DURACAO_MINIMA_DA_JANELA_MINUTOS = 60

/** Padrão: de segunda a sexta, 9h às 18h. */
export const JANELA_PADRAO: JanelaDeEnvio = {
  dias: [1, 2, 3, 4, 5],
  inicioMinutos: 9 * 60,
  fimMinutos: 18 * 60,
}

/** Erros de configuração da janela, em português, prontos para a tela. Lista vazia = válida. */
export function errosDaJanela(janela: JanelaDeEnvio): string[] {
  const erros: string[] = []
  if (janela.dias.length === 0) erros.push('Escolha pelo menos um dia.')
  if (janela.dias.some((dia) => !(DIAS_PERMITIDOS as readonly number[]).includes(dia))) {
    erros.push('Só é possível enviar de segunda a sábado.')
  }
  if (new Set(janela.dias).size !== janela.dias.length) erros.push('Há dias repetidos.')
  if (!Number.isInteger(janela.inicioMinutos) || !Number.isInteger(janela.fimMinutos)) {
    erros.push('Horários inválidos.')
  } else {
    if (janela.inicioMinutos < INICIO_MAIS_CEDO_MINUTOS)
      erros.push('O início não pode ser antes das 8h.')
    if (janela.fimMinutos > FIM_MAIS_TARDE_MINUTOS) erros.push('O fim não pode ser depois das 20h.')
    if (janela.fimMinutos - janela.inicioMinutos < DURACAO_MINIMA_DA_JANELA_MINUTOS) {
      erros.push('A janela precisa ter pelo menos 1 hora.')
    }
  }
  return erros
}

export function janelaValida(janela: JanelaDeEnvio): boolean {
  return errosDaJanela(janela).length === 0
}

function exigirJanelaValida(janela: JanelaDeEnvio): void {
  const erros = errosDaJanela(janela)
  if (erros.length > 0) throw new RangeError(`Janela de envio inválida: ${erros.join(' ')}`)
}

/** O instante está dentro da janela? Início incluído, fim excluído (às 18:00 em ponto já fechou). */
export function dentroDaJanela(janela: JanelaDeEnvio, instante: Instante): boolean {
  exigirJanelaValida(janela)
  const { diaDaSemana, minutosDoDia } = horarioDeBrasilia(instante)
  return (
    janela.dias.includes(diaDaSemana) &&
    minutosDoDia >= janela.inicioMinutos &&
    minutosDoDia < janela.fimMinutos
  )
}

/**
 * Primeiro instante, a partir de `instante`, em que a janela está aberta. Se já estiver aberta,
 * devolve o próprio `instante`.
 *
 * `margemNoFimMs` trata como fechado o final da janela: com margem de 1 minuto, um horário "não
 * antes de" às 17:59:30 vai para a próxima abertura, porque o agendador poderia disparar só às
 * 18:00:56, já fora da janela.
 */
export function proximaAberturaDaJanela(
  janela: JanelaDeEnvio,
  instante: Instante,
  margemNoFimMs = 0,
): Instante {
  exigirJanelaValida(janela)
  const meiaNoite = meiaNoiteDeBrasilia(instante)
  // 8 dias cobrem qualquer combinação de dias permitidos (há pelo menos um por semana).
  for (let d = 0; d <= 7; d++) {
    const meiaNoiteDoDia = meiaNoite + d * DIA_MS
    const { diaDaSemana } = horarioDeBrasilia(meiaNoiteDoDia)
    if (!janela.dias.includes(diaDaSemana)) continue
    const abertura = meiaNoiteDoDia + janela.inicioMinutos * MINUTO_MS
    const fechamento = meiaNoiteDoDia + janela.fimMinutos * MINUTO_MS - margemNoFimMs
    if (instante < abertura) return abertura
    if (instante < fechamento) return instante
  }
  /* istanbul ignore next -- inalcançável com janela válida */
  throw new Error('Janela sem abertura na próxima semana.')
}

/**
 * Primeiro instante, a partir de `instante`, na janela, mantendo a hora do dia (decisão do
 * fundador, 07/12/2026). Se a janela estiver aberta, devolve o próprio `instante`. Se só o dia
 * estiver fora (dia sem envio), vai para a mesma hora do próximo dia de envio: quinta às 15h sem
 * envio vira segunda às 15h.
 *
 * Se a hora estiver fora da janela, vale a próxima abertura (`proximaAberturaDaJanela`). A janela
 * tem o mesmo horário todos os dias e a abordagem sai dentro dela, então isso só acontece com a
 * abordagem no último minuto (fechado por `margemNoFimMs`) ou com a janela alterada depois dela.
 * Na abertura, essas retomadas têm o dia inteiro para sair; no fim da janela só caberia uma, e o
 * resto ficaria para o dia seguinte.
 */
export function mesmaHoraNaJanela(
  janela: JanelaDeEnvio,
  instante: Instante,
  margemNoFimMs = 0,
): Instante {
  exigirJanelaValida(janela)
  const meiaNoite = meiaNoiteDeBrasilia(instante)
  const horaDoDia = instante - meiaNoite
  const horaNaJanela =
    horaDoDia >= janela.inicioMinutos * MINUTO_MS &&
    horaDoDia < janela.fimMinutos * MINUTO_MS - margemNoFimMs
  if (!horaNaJanela) return proximaAberturaDaJanela(janela, instante, margemNoFimMs)
  // 8 dias cobrem qualquer combinação de dias permitidos (há pelo menos um por semana).
  for (let d = 0; d <= 7; d++) {
    const meiaNoiteDoDia = meiaNoite + d * DIA_MS
    const { diaDaSemana } = horarioDeBrasilia(meiaNoiteDoDia)
    if (janela.dias.includes(diaDaSemana)) return meiaNoiteDoDia + horaDoDia
  }
  /* istanbul ignore next -- inalcançável com janela válida */
  throw new Error('Janela sem dia de envio na próxima semana.')
}
