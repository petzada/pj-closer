// Regras puras da tela da descida: datas no horário de Brasília, as vagas que sobram para escolher
// e quais caixas travam.
import type { VisaoDaDescida } from '@shared/agentes/descida'

const DATA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'America/Sao_Paulo',
})
const MES = new Intl.DateTimeFormat('pt-BR', {
  month: 'short',
  year: 'numeric',
  timeZone: 'America/Sao_Paulo',
})

/** "05/01/2027". */
export function dataLonga(instante: number): string {
  return DATA.format(instante)
}

/** "mai/2026". */
export function mesEAno(instante: number): string {
  return MES.format(instante).replace(/\.? de /, '/')
}

/** Vagas para escolher além do principal, que ocupa uma. */
export function vagasParaEscolher(visao: Pick<VisaoDaDescida, 'vagas'>): number {
  return Math.max(0, visao.vagas - 1)
}

/** Os agentes que ficam sem escolha nova: a escolha salva ou, sem ela, os mais antigos. */
export function marcadosDeInicio(visao: Pick<VisaoDaDescida, 'agentes'>): string[] {
  return visao.agentes.filter((a) => !a.principal && a.fica).map((a) => a.id)
}

/** Com as vagas cheias, as caixas não marcadas travam (quadro 02). */
export function caixaTravada(marcados: readonly string[], id: string, vagas: number): boolean {
  return !marcados.includes(id) && marcados.length >= vagas
}
