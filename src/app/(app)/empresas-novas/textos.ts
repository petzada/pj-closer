// Textos das telas de empresas novas que dependem dos números e das escolhas. Funções puras, para
// a tela e para os testes. Antes do resultado, nada aqui fala em "com WhatsApp" (R7.2).
import { formatarNumero, nomeDaCidade } from '@/components/base/busca-em-etapas'
import {
  NOME_DO_PORTE,
  PORTES_DA_RECEITA,
  type BuscaAnteriorDaReceita,
  type CotaDaReceita,
  type JanelaDeAbertura,
  type PorteDaReceita,
} from '@shared/contratos/receita'
import { DIA_MS, HORA_MS, type Instante } from '@shared/contratos/tempo'

export function plural(quantidade: number, um: string, varios: string): string {
  return `${formatarNumero(quantidade)} ${quantidade === 1 ? um : varios}`
}

function juntar(partes: string[]): string {
  if (partes.length <= 1) return partes.join('')
  return `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}`
}

/** "9602502" → "9602-5/02", como a Receita escreve o CNAE. */
export function formatarCnae(cnae: string): string {
  if (!/^\d{7}$/.test(cnae)) return cnae
  return `${cnae.slice(0, 4)}-${cnae.slice(4, 5)}/${cnae.slice(5)}`
}

/** "clínica de estética" → "Clínica de estética". */
export function comMaiuscula(texto: string): string {
  const limpo = texto.trim().replace(/\s+/g, ' ')
  return limpo.charAt(0).toLocaleUpperCase('pt-BR') + limpo.slice(1)
}

/** "Clínica de estética · 2 atividades": a pílula do ramo nas etapas seguintes. */
export function resumoDoRamo(nicho: string, atividades: number): string {
  return `${comMaiuscula(nicho)} · ${plural(atividades, 'atividade', 'atividades')}`
}

/** O nome de cada janela nas opções do recorte. */
export const NOME_DA_JANELA: Record<JanelaDeAbertura, string> = {
  30: '30 dias',
  90: '90 dias',
  180: '6 meses',
  365: '1 ano',
}

/** "nos últimos 90 dias", "no último ano". */
export function trechoDaJanela(janela: JanelaDeAbertura): string {
  return janela === 365 ? 'no último ano' : `nos últimos ${NOME_DA_JANELA[janela]}`
}

/** O porte como a tela mostra (o mockup aprovado chama os "demais" de "Média ou grande"). */
export const NOME_DO_PORTE_NA_TELA: Record<PorteDaReceita, string> = {
  ...NOME_DO_PORTE,
  demais: 'Média ou grande',
}

/** "todos os portes", "sem MEI", "só microempresa e pequena empresa". */
export function resumoDosPortes(portes: PorteDaReceita[]): string {
  if (PORTES_DA_RECEITA.every((porte) => portes.includes(porte))) return 'todos os portes'
  if (portes.length === PORTES_DA_RECEITA.length - 1 && !portes.includes('mei')) return 'sem MEI'
  const nomes = PORTES_DA_RECEITA.filter((porte) => portes.includes(porte)).map((porte) =>
    porte === 'mei' ? 'MEI' : NOME_DO_PORTE_NA_TELA[porte].toLocaleLowerCase('pt-BR'),
  )
  return `só ${juntar(nomes)}`
}

/** "Até 90 dias · todos os portes": a pílula do recorte e a linha da busca anterior. */
export function resumoDoRecorte(janela: JanelaDeAbertura, portes: PorteDaReceita[]): string {
  return `Até ${NOME_DA_JANELA[janela]} · ${resumoDosPortes(portes)}`
}

const FUSO_DE_BRASILIA_MS = 3 * HORA_MS

/** "27/11", no dia de Brasília. */
export function dataCurta(instante: Instante): string {
  const local = new Date(instante - FUSO_DE_BRASILIA_MS)
  const dia = String(local.getUTCDate()).padStart(2, '0')
  const mes = String(local.getUTCMonth() + 1).padStart(2, '0')
  return `${dia}/${mes}`
}

/** "Aberta há 18 dias", contando os dias de Brasília. */
export function abertaHa(abertaEm: Instante, agora: Instante): string {
  const dia = (instante: Instante) => Math.floor((instante - FUSO_DE_BRASILIA_MS) / DIA_MS)
  const dias = Math.max(0, dia(agora) - dia(abertaEm))
  if (dias === 0) return 'Aberta hoje'
  return `Aberta há ${plural(dias, 'dia', 'dias')}`
}

/** "Clínica de estética em Santo André / SP". */
export function tituloDaBusca(nicho: string, cidade: BuscaAnteriorDaReceita['cidade']): string {
  const lugar = cidade.uf ? nomeDaCidade(cidade) : cidade.nome
  return `${comMaiuscula(nicho)} em ${lugar}`
}

/** "Até 90 dias · todos os portes · feita em 27/11 · 17 empresas com WhatsApp". */
export function detalheDaBuscaAnterior(busca: BuscaAnteriorDaReceita): string {
  const empresas =
    busca.empresas === 0
      ? 'nenhuma empresa com WhatsApp'
      : `${plural(busca.empresas, 'empresa', 'empresas')} com WhatsApp`
  return [
    resumoDoRecorte(busca.filtros.janelaDias, busca.filtros.portes),
    `feita em ${dataCurta(busca.criadoEm)}`,
    empresas,
  ].join(' · ')
}

/** A cota acabou (a conta do fundador nunca fica sem). */
export function cotaEsgotada(cota: CotaDaReceita): boolean {
  return !cota.ilimitada && cota.usadas >= cota.limite
}

/** "Gasta 1 das suas 100 buscas do mês (12 usadas)." */
export function notaDaCota(cota: CotaDaReceita): string {
  if (cota.ilimitada) return 'Sua conta não tem limite de buscas.'
  return `Gasta 1 das suas ${cota.limite} buscas do mês (${formatarNumero(cota.usadas)} ${cota.usadas === 1 ? 'usada' : 'usadas'}).`
}

/** O ganho do recorte: "empresas abertas nos últimos 90 dias, 61 com celular". */
export function tituloDoRecorte(janela: JanelaDeAbertura, comCelular: number): string {
  return `empresas abertas ${trechoDaJanela(janela)}, ${formatarNumero(comCelular)} com celular`
}

/**
 * A explicação do resultado de uma busca nova: "O PJ Closer conferiu 60 empresas abertas nos últimos 90
 * dias: 19 não têm WhatsApp em nenhum número e ficaram de fora."
 */
export function explicacaoDoResultado(
  lidas: number,
  descartadas: number,
  janela: JanelaDeAbertura,
): string {
  const conferidas = `O PJ Closer conferiu ${plural(lidas, 'empresa aberta', 'empresas abertas')} ${trechoDaJanela(janela)}`
  if (descartadas === 0) return `${conferidas}: todas têm WhatsApp.`
  const fora =
    descartadas === 1
      ? '1 não tem WhatsApp em nenhum número e ficou de fora'
      : `${formatarNumero(descartadas)} não têm WhatsApp em nenhum número e ficaram de fora`
  return `${conferidas}: ${fora}.`
}

/** Recado depois de pôr empresas numa campanha. */
export function resumoDoEnvio(adicionados: number, ignorados: number): string {
  const entraram =
    adicionados === 1 ? '1 empresa entrou na fila' : `${adicionados} empresas entraram na fila`
  if (ignorados === 0) return `${entraram}.`
  const fora =
    ignorados === 1
      ? '1 foi ignorada porque já tinha sido abordada ou já estava em outra campanha'
      : `${ignorados} foram ignoradas porque já tinham sido abordadas ou já estavam em outra campanha`
  return `${entraram}; ${fora}.`
}
