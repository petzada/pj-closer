// Próximo envio (decisões do fundador, 08/12/2026, `docs/prd.md`, tema 6,
// item 3): quando sai a próxima mensagem iniciada de um vendedor e, se nada sai agora, por quê.
//
// É estimativa para a tela ("por volta das 14:32"), pelas mesmas regras que o motor usa em
// `processarConta` (`motor/src/campanha/conta.ts`): janela, limite do dia, agenda do dia, ritmo do
// começo da conexão e intervalo entre mensagens. O sorteio do intervalo fica no meio da faixa; o
// motor sorteia de verdade e confere tudo de novo na hora do envio. Nunca devolve hora no passado.
import type {
  EstadoDaCampanha,
  MotivoDaEspera,
  MotivoDePausa,
  ProximoEnvio,
  RitmoDeEnvio,
} from '../contratos/campanha'
import { HORA_MS, MINUTO_MS, type Instante } from '../contratos/tempo'
import type { EstadoDaConexao } from '../contratos/whatsapp'
import type { Aleatorio } from './aleatorio'
import {
  agendaDaContaNoDia,
  MARGEM_NO_FIM_DA_JANELA_MS,
  proximoEnvio as proximoHorarioPeloIntervalo,
  TETO_POR_HORA,
} from './agenda'
import { meiaNoiteSeguinte } from './brasilia'
import { CARENCIA_DA_CONEXAO_NOVA_MS, ritmoDaConexao, type InicioDaConexao } from './inicio'
import { proximaAberturaDaJanela, type JanelaDeEnvio } from './janela'
import { cabeNoLimite, iniciadasNoDia, limiteAtualPorSaude, type ContagemDoDia } from './rampa'

/** O "sorteio" da estimativa: o meio de cada faixa (intervalo e atraso na abertura). */
const MEIO_DA_FAIXA: Aleatorio = () => 0.5

/** O que se lê do vendedor para estimar a próxima mensagem dele. */
export interface EstadoParaOProximoEnvio {
  agora: Instante
  /** Semente da agenda do dia (a mesma do motor: o id do vendedor). */
  vendedorId: string
  /**
   * Conexão viva do vendedor. `null` ou `conectadaEm` nulo: nunca conectou um número. Com
   * `desconectadaEm`, a queda recente fica na carência (`conexaoEmCarencia`).
   */
  conexao: {
    estado: EstadoDaConexao
    conectadaEm: Instante | null
    desconectadaEm?: Instante | null
  } | null
  /** Começo da conexão viva (`repositorioDeSaude.inicioDaConexao`). `null` sem conexão. */
  inicio: InicioDaConexao | null
  /**
   * Pausa que vale agora para o vendedor: a gravada no estado de envio ou a que o motor poria no
   * próximo ciclo (assinatura, vaga do adicional, suspensão pela equipe). A queda do número não
   * entra aqui: vem de `conexao`.
   */
  pausa: MotivoDePausa | null
  janela: JanelaDeEnvio
  /**
   * Limite por saúde, reduzido da volta de pausa e ritmo escolhido (`limiteAtualPorSaude`). `null`:
   * o vendedor ainda não tem estado de envio (vale o limite inicial).
   */
  saude: {
    limitePorSaude: number
    limiteReduzido: number | null
    ritmoDeEnvio?: RitmoDeEnvio | null
  } | null
  contagem: ContagemDoDia
  ultimoEnvioEm: Instante | null
  /** Horários das últimas mensagens iniciadas (`abordagensRecentes`), do mais antigo ao mais novo. */
  recentes: readonly Instante[]
  /** Item pendente mais próximo (`proximoHorarioPendente`): `0` se algum já pode sair. */
  pendenteEm: Instante | null
  /** Próximo ciclo que o motor gravou (`proximoEnvioEm`): ele não envia antes disso. */
  agendadoEm: Instante | null
}

/** Uma campanha, para saber se ela herda a estimativa do vendedor. */
export interface CampanhaParaOProximoEnvio {
  estado: EstadoDaCampanha
  emFoco: boolean
  /** Empresas esperando a abordagem (pendentes ou saindo). */
  naFila: number
}

/**
 * Carência antes de pausar por conexão caída. O WhatsMiau derruba e reabre a sessão em segundos
 * várias vezes por dia (#122: em 24 h, 423 quedas em 35 contas; 72% voltaram em até 5 s, 91% em
 * até 1 min e 93% em até 3 min). Queda mais nova que isto não pausa a conta: o ciclo do motor só
 * espera e confere de novo. Passado o prazo com o número ainda fora, pausa.
 */
export const CARENCIA_DA_QUEDA_MS = 3 * MINUTO_MS

/**
 * A conexão caiu há menos de `CARENCIA_DA_QUEDA_MS`? Só vale para a queda comum (`desconectada`);
 * sem conexão, aguardando QR code ou banida não têm carência. O motor (`processarConta`) e a
 * previsão usam a mesma regra.
 */
export function conexaoEmCarencia(
  conexao: { estado: EstadoDaConexao; desconectadaEm?: Instante | null } | null,
  agora: Instante,
): boolean {
  return (
    conexao?.estado === 'desconectada' &&
    conexao.desconectadaEm != null &&
    agora - conexao.desconectadaEm < CARENCIA_DA_QUEDA_MS
  )
}

function semPrevisao(motivo: MotivoDaEspera): ProximoEnvio {
  return { estimadoEm: null, motivo }
}

/**
 * Vez da próxima mensagem iniciada na agenda do dia: o horário previsto para a `quantidade`-ésima,
 * sem passar de `TETO_POR_HORA` por hora e mantendo a distância da agenda desde a última real.
 * Agenda cheia: a abertura da janela do dia seguinte. É a conta que o motor usa em `processarConta`
 * (`motor/src/campanha/conta.ts`), que importa esta função.
 */
export function vezNaAgendaDoDia(
  horarios: readonly Instante[],
  horariosSemDistribuicao: readonly Instante[],
  quantidade: number,
  recentes: readonly Instante[],
  janela: JanelaDeEnvio,
  agora: Instante,
): Instante {
  const previsto = horarios[quantidade]
  if (previsto === undefined) return proximaAberturaDaJanela(janela, meiaNoiteSeguinte(agora))
  const anterior = horariosSemDistribuicao[quantidade - 1]
  const ultimoReal = recentes.at(-1)
  const tetoDaHora = recentes.at(-TETO_POR_HORA)
  return proximaAberturaDaJanela(
    janela,
    Math.max(
      previsto,
      tetoDaHora === undefined ? 0 : tetoDaHora + HORA_MS,
      anterior === undefined || ultimoReal === undefined
        ? 0
        : ultimoReal + horariosSemDistribuicao[quantidade]! - anterior,
    ),
  )
}

/**
 * Próxima mensagem iniciada do vendedor. O motivo segue a ordem de `MOTIVOS_DA_ESPERA` (os da
 * campanha ficam com `proximoEnvioDaCampanha`). Com número, sem pausa, a hora estimada é a mais
 * tarde entre: o intervalo desde a última mensagem (com a janela, a trava do começo da conexão e o
 * limite do dia), a vez na agenda do dia, o item pendente mais próximo e o próximo ciclo gravado.
 */
export function proximoEnvioDoVendedor(e: EstadoParaOProximoEnvio): ProximoEnvio {
  const { agora, janela, contagem } = e
  if (!e.conexao || e.conexao.conectadaEm === null || !e.inicio) return semPrevisao('sem_numero')
  // Queda de segundos (carência): o motor não pausa e confere de novo; a estimativa segue normal.
  if (e.conexao.estado !== 'conectada' && !conexaoEmCarencia(e.conexao, agora))
    return semPrevisao('desconectado')
  if (e.pausa) return { estimadoEm: null, motivo: 'envios_pausados', motivoDaPausa: e.pausa }

  const ritmo = ritmoDaConexao(e.inicio, agora)
  const limitePorSaude = Math.max(1, limiteAtualPorSaude(e.saude))
  const sessaoNova = ritmo.periodo !== 'normal'
  const carenciaAte = e.inicio.inicioDaSessao + CARENCIA_DA_CONEXAO_NOVA_MS
  const agenda = (distribuir: boolean) =>
    agendaDaContaNoDia(
      e.vendedorId,
      agora,
      janela,
      limitePorSaude,
      sessaoNova,
      carenciaAte,
      distribuir,
    )
  const horarios = agenda(true)
  const vez = vezNaAgendaDoDia(
    horarios,
    agenda(false),
    iniciadasNoDia(contagem, agora),
    e.recentes,
    janela,
    agora,
  )
  const peloIntervalo = proximoHorarioPeloIntervalo({
    agora,
    ultimoEnvioEm: e.ultimoEnvioEm,
    janela,
    limite: limitePorSaude,
    contagem,
    aleatorio: MEIO_DA_FAIXA,
    intervalo: ritmo.intervalo,
    naoAntesDe: ritmo.naoAntesDe,
  })
  const estimadoEm = Math.max(agora, peloIntervalo, vez, e.pendenteEm ?? 0, e.agendadoEm ?? 0)

  let motivo: MotivoDaEspera | null = null
  if (ritmo.naoAntesDe !== null && agora < ritmo.naoAntesDe) motivo = 'aquecimento'
  // O limite do dia é a agenda de hoje (o motor usa `horarios.length`); dia sem agenda é janela.
  else if (horarios.length > 0 && !cabeNoLimite(contagem, horarios.length, agora))
    motivo = 'limite_do_dia'
  // O último minuto da janela já conta como fechado: o motor não agenda nada nele.
  else if (proximaAberturaDaJanela(janela, agora, MARGEM_NO_FIM_DA_JANELA_MS) !== agora)
    motivo = 'fora_do_horario'
  return { estimadoEm, motivo }
}

/**
 * Próxima mensagem de uma campanha: a pausada, a sem empresa esperando a abordagem e a fora de foco
 * têm o motivo delas, sem hora; as demais herdam a estimativa do vendedor.
 */
export function proximoEnvioDaCampanha(
  campanha: CampanhaParaOProximoEnvio,
  doVendedor: ProximoEnvio,
): ProximoEnvio {
  if (campanha.estado === 'pausada') return semPrevisao('campanha_pausada')
  if (campanha.estado !== 'ativa' || campanha.naFila === 0) return semPrevisao('sem_fila')
  if (!campanha.emFoco) return semPrevisao('fora_de_foco')
  return doVendedor
}
