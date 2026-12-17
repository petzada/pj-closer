// Formato do `.csv` da exportação "Funil e conversas" (tema 7, item 9). Funções puras: recebem as
// linhas já lidas (`./exportacao.ts`) e devolvem o texto do arquivo, no formato de
// `shared/contratos/planilha.ts`: separador `;`, UTF-8 com BOM, datas `DD/MM/AAAA HH:MM` de
// Brasília, valor em reais com vírgula e fatos do lead separados por ` | `.
import { FUSO_DO_PRODUTO } from '../../../contratos/conta'
import {
  CABECALHO_DA_EXPORTACAO,
  COLUNAS_DA_EXPORTACAO,
  SEPARADOR_DA_EXPORTACAO,
  SEPARADOR_DOS_FATOS_NA_EXPORTACAO,
  type ColunaDaExportacao,
} from '../../../contratos/planilha'
import { normalizarTelefone } from '../../../places/telefone'

/** Marca de ordem de bytes: o Excel só lê o arquivo como UTF-8 (acentos certos) com ela. */
export const BOM = '﻿'

/** Uma linha do arquivo, coluna a coluna, já como texto (vazio = sem valor). */
export type LinhaDaExportacao = Record<ColunaDaExportacao, string>

/**
 * Começos que a planilha lê como fórmula (`=`, `+`, `-`, `@`) ou que abrem caminho para uma (tab e
 * retorno de carro). O dado vem do lead e do Google: nunca vira fórmula no computador do usuário.
 */
const INICIO_DE_FORMULA = /^[=+\-@\t\r]/

/**
 * Uma célula pronta para o arquivo: com `'` na frente se começar como fórmula, e entre aspas (com
 * as aspas internas dobradas) se tiver separador, aspas ou quebra de linha.
 */
export function celula(valor: string): string {
  const seguro = INICIO_DE_FORMULA.test(valor) ? `'${valor}` : valor
  return /["\r\n]/.test(seguro) || seguro.includes(SEPARADOR_DA_EXPORTACAO)
    ? `"${seguro.replace(/"/g, '""')}"`
    : seguro
}

const DATA_E_HORA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO_DO_PRODUTO,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** `DD/MM/AAAA HH:MM` no horário de Brasília. `null`: vazio. */
export function dataDaExportacao(horario: number | null): string {
  if (horario === null) return ''
  const partes = Object.fromEntries(
    DATA_E_HORA.formatToParts(new Date(horario)).map((p) => [p.type, p.value]),
  )
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`
}

/** Centavos em reais com vírgula e sem separador de milhar (`1234,50`). `null`: vazio. */
export function reaisDaExportacao(centavos: number | null): string {
  if (centavos === null) return ''
  const sinal = centavos < 0 ? '-' : ''
  const absoluto = Math.abs(centavos)
  return `${sinal}${Math.floor(absoluto / 100)},${String(absoluto % 100).padStart(2, '0')}`
}

/**
 * O telefone num formato que a planilha não converte em número (o Excel faria `5,51E+12`) e que a
 * importação aceita de volta (`normalizarTelefone`): o brasileiro como se escreve, com o DDD entre
 * parênteses (`(11) 99999-8888`, `(11) 3333-4444`). Sem o `+55` na frente de propósito: célula que
 * começa com `+` a planilha lê como fórmula, e a trava de fórmula (`celula`) poria um `'` visível.
 * Número de fora do Brasil sai como `+<dígitos>` (com o `'` da trava).
 */
export function telefoneDaExportacao(telefone: string): string {
  if (!telefone.trim()) return ''
  const brasileiro = normalizarTelefone(telefone)
  if (!brasileiro) return `+${telefone.replace(/\D/g, '')}`
  const ddd = brasileiro.slice(2, 4)
  const numero = brasileiro.slice(4)
  return `(${ddd}) ${numero.slice(0, -4)}-${numero.slice(-4)}`
}

/** Os fatos que o lead contou, numa célula só. */
export function fatosDaExportacao(fatos: string[] | null): string {
  return (fatos ?? [])
    .map((fato) => fato.trim())
    .filter(Boolean)
    .join(SEPARADOR_DOS_FATOS_NA_EXPORTACAO)
}

/** O arquivo inteiro: BOM, cabeçalho e uma linha por empresa, com fim de linha `\r\n`. */
export function montarCsv(linhas: LinhaDaExportacao[]): string {
  const cabecalho = COLUNAS_DA_EXPORTACAO.map((coluna) => celula(CABECALHO_DA_EXPORTACAO[coluna]))
  const corpo = linhas.map((linha) =>
    COLUNAS_DA_EXPORTACAO.map((coluna) => celula(linha[coluna])).join(SEPARADOR_DA_EXPORTACAO),
  )
  return `${BOM}${[cabecalho.join(SEPARADOR_DA_EXPORTACAO), ...corpo].join('\r\n')}\r\n`
}
