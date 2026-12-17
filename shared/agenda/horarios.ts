// Horários livres a partir dos ocupados da agenda (RF32). Regra pura, no fuso de Brasília.
//
// - Só dentro do horário comercial (`JANELA_PADRAO`: segunda a sexta, 9h às 18h): a reunião começa
//   e termina no mesmo dia, dentro da janela.
// - Inícios em passos de 30 minutos (9h, 9h30, 10h...), nunca antes de `de` e terminando até `ate`.
// - Nenhum horário encosta num ocupado (encostar na borda vale: 10h às 11h livre depois de um
//   ocupado que termina às 10h).
// - Opções espalhadas: no máximo uma por turno (manhã, antes do meio-dia; tarde, a partir dele) de
//   cada dia. Três horários seguidos na mesma manhã não dão escolha de verdade ao lead.
import { JANELA_PADRAO, type JanelaDeEnvio } from '../contratos/conta'
import { MINUTO_MS, type Instante } from '../contratos/tempo'
import { horarioDeBrasilia } from '../regras/brasilia'
import type { IntervaloOcupado } from './google'

export const PASSO_DOS_HORARIOS_MINUTOS = 30
/** Meio-dia: divide manhã e tarde. */
const MEIO_DIA_MINUTOS = 12 * 60

export interface PedidoDeLivres {
  ocupados: IntervaloOcupado[]
  de: Instante
  ate: Instante
  duracaoMinutos: number
  janela?: JanelaDeEnvio
}

export interface Livre {
  inicioEm: Instante
  fimEm: Instante
}

/** Todos os inícios possíveis (passo de 30 minutos) livres e dentro da janela, em ordem. */
export function horariosLivresDaAgenda(pedido: PedidoDeLivres): Livre[] {
  const janela = pedido.janela ?? JANELA_PADRAO
  const duracaoMs = pedido.duracaoMinutos * MINUTO_MS
  if (duracaoMs <= 0 || pedido.ate <= pedido.de) return []
  const passoMs = PASSO_DOS_HORARIOS_MINUTOS * MINUTO_MS
  // Brasília é UTC-3 o ano inteiro e 30 minutos dividem 3 horas: o passo em UTC cai na meia hora
  // de Brasília também.
  const primeiro = Math.ceil(pedido.de / passoMs) * passoMs
  const livres: Livre[] = []
  for (let inicio = primeiro; inicio + duracaoMs <= pedido.ate; inicio += passoMs) {
    const fim = inicio + duracaoMs
    const { diaDaSemana, minutosDoDia } = horarioDeBrasilia(inicio)
    if (!janela.dias.includes(diaDaSemana)) continue
    if (minutosDoDia < janela.inicioMinutos) continue
    if (minutosDoDia + pedido.duracaoMinutos > janela.fimMinutos) continue
    if (pedido.ocupados.some((o) => o.inicioEm < fim && o.fimEm > inicio)) continue
    livres.push({ inicioEm: inicio, fimEm: fim })
  }
  return livres
}

/** Fica com o primeiro horário de cada turno (manhã ou tarde) de cada dia, em ordem. */
export function espalharPorTurno(livres: Livre[]): Livre[] {
  const turnos = new Set<string>()
  const escolhidos: Livre[] = []
  for (const livre of livres) {
    const { dia, minutosDoDia } = horarioDeBrasilia(livre.inicioEm)
    const turno = `${dia}:${minutosDoDia < MEIO_DIA_MINUTOS ? 'manha' : 'tarde'}`
    if (turnos.has(turno)) continue
    turnos.add(turno)
    escolhidos.push(livre)
  }
  return escolhidos
}
