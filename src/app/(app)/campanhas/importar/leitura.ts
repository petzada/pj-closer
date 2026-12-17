// Leitura da planilha no navegador (melhorias do feedback, tema 7, item 3): o `.csv` sem
// dependência e o `.xlsx` pelo `read-excel-file`, carregado só quando a pessoa escolhe um `.xlsx`.
// Nada daqui roda no servidor: ele recebe as linhas já separadas e confere tudo de novo.
import {
  EXTENSOES_DA_PLANILHA,
  TAMANHO_MAXIMO_DO_ARQUIVO_DA_PLANILHA,
  type ExtensaoDaPlanilha,
} from '@shared/contratos/planilha'

/** A planilha como a tela trabalha: só as linhas com algum dado, com as células em texto. */
export interface PlanilhaLida {
  nomeDoArquivo: string
  /** Linhas com dados, na ordem do arquivo (a primeira costuma ser a dos títulos). */
  linhas: string[][]
  /** O número de cada linha na planilha (1 é a primeira), para apontar onde está o problema. */
  numeros: number[]
  /** Quantas colunas a planilha tem (a linha mais comprida). */
  colunas: number
}

/** Por que o arquivo não serviu. A tela tem um recado para cada motivo. */
export type MotivoDaLeitura = 'tipo' | 'grande_demais' | 'ilegivel' | 'vazia'

export class ErroDeLeitura extends Error {
  constructor(public readonly motivo: MotivoDaLeitura) {
    super(motivo)
    this.name = 'ErroDeLeitura'
  }
}

/** A extensão aceita do arquivo, ou `null` (PDF, foto, `.xls` antigo, `.ods`). */
export function extensaoDaPlanilha(nomeDoArquivo: string): ExtensaoDaPlanilha | null {
  const nome = nomeDoArquivo.trim().toLowerCase()
  return EXTENSOES_DA_PLANILHA.find((extensao) => nome.endsWith(extensao)) ?? null
}

/**
 * O texto de um `.csv`. O Excel em português costuma gravar em Windows-1252 (e o "Texto Unicode",
 * em UTF-16); o Google Planilhas, em UTF-8. Tenta o UTF-8 primeiro: se os bytes não forem UTF-8
 * válido, lê como Windows-1252, que é o que mantém os acentos.
 */
export function decodificarTexto(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

const SEPARADORES = [';', ',', '\t'] as const

/** O separador do arquivo: o que mais aparece na primeira linha, fora das aspas. */
function separadorDoCsv(texto: string): string {
  const contagem = new Map<string, number>(SEPARADORES.map((s) => [s, 0]))
  let entreAspas = false
  for (const letra of texto) {
    if (letra === '"') entreAspas = !entreAspas
    else if (!entreAspas && (letra === '\n' || letra === '\r')) break
    else if (!entreAspas && contagem.has(letra)) contagem.set(letra, (contagem.get(letra) ?? 0) + 1)
  }
  // No empate (inclusive zero), o `;`: é o que o Excel em português grava.
  return SEPARADORES.reduce((melhor, s) =>
    (contagem.get(s) ?? 0) > (contagem.get(melhor) ?? 0) ? s : melhor,
  )
}

/**
 * Separa um `.csv` em linhas e células. Aceita `;`, `,` ou tabulação como separador, campo entre
 * aspas (com o separador, quebra de linha e `""` dentro), fim de linha do Windows e a marca de
 * início (BOM). As células saem como estão no arquivo; quem limpa é `linhasComDados`.
 */
export function lerCsv(bruto: string): string[][] {
  const texto = bruto.charCodeAt(0) === 0xfeff ? bruto.slice(1) : bruto
  const separador = separadorDoCsv(texto)
  const linhas: string[][] = []
  let linha: string[] = []
  let celula = ''
  let entreAspas = false
  for (let i = 0; i < texto.length; i += 1) {
    const letra = texto[i]
    if (entreAspas) {
      if (letra !== '"') celula += letra
      else if (texto[i + 1] === '"') {
        celula += '"'
        i += 1
      } else entreAspas = false
    } else if (letra === '"' && celula.trim() === '') {
      celula = ''
      entreAspas = true
    } else if (letra === separador) {
      linha.push(celula)
      celula = ''
    } else if (letra === '\n' || letra === '\r') {
      if (letra === '\r' && texto[i + 1] === '\n') i += 1
      linha.push(celula)
      linhas.push(linha)
      linha = []
      celula = ''
    } else celula += letra
  }
  if (celula !== '' || linha.length > 0) {
    linha.push(celula)
    linhas.push(linha)
  }
  return linhas
}

/** Uma célula do `.xlsx` em texto (telefone guardado como número vira os dígitos dele). */
export function textoDaCelula(valor: unknown): string {
  if (valor === null || valor === undefined) return ''
  if (typeof valor === 'string') return valor
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : ''
  if (typeof valor === 'boolean') return valor ? 'sim' : 'não'
  if (valor instanceof Date) return valor.toLocaleDateString('pt-BR', { timeZone: 'UTC' })
  return String(valor)
}

/**
 * Fica só com as linhas que têm algum dado, guardando o número de cada uma na planilha, e apara os
 * espaços das células. Planilha sem nenhuma linha com dado é `vazia`.
 */
export function linhasComDados(
  nomeDoArquivo: string,
  bruto: readonly (readonly unknown[])[],
): PlanilhaLida {
  const linhas: string[][] = []
  const numeros: number[] = []
  let colunas = 0
  bruto.forEach((linha, indice) => {
    const celulas = linha.map((valor) => textoDaCelula(valor).replace(/\s+/g, ' ').trim())
    while (celulas.length > 0 && celulas[celulas.length - 1] === '') celulas.pop()
    if (celulas.length === 0) return
    linhas.push(celulas)
    numeros.push(indice + 1)
    colunas = Math.max(colunas, celulas.length)
  })
  if (linhas.length === 0) throw new ErroDeLeitura('vazia')
  return { nomeDoArquivo, linhas, numeros, colunas }
}

/** Um `.xlsx` é um zip: começa por "PK". */
function ehZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b
}

/**
 * Lê o arquivo escolhido. Lança `ErroDeLeitura` com o motivo quando ele não serve: tipo errado,
 * grande demais, ilegível (corrompido, com senha, conteúdo de outro tipo) ou vazio.
 */
export async function lerArquivo(arquivo: File): Promise<PlanilhaLida> {
  const extensao = extensaoDaPlanilha(arquivo.name)
  if (!extensao) throw new ErroDeLeitura('tipo')
  if (arquivo.size > TAMANHO_MAXIMO_DO_ARQUIVO_DA_PLANILHA) throw new ErroDeLeitura('grande_demais')
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await arquivo.arrayBuffer())
  } catch {
    throw new ErroDeLeitura('ilegivel')
  }
  if (bytes.length === 0) throw new ErroDeLeitura('vazia')

  if (extensao === '.xlsx') {
    if (!ehZip(bytes)) throw new ErroDeLeitura('ilegivel')
    let folha: unknown[][]
    try {
      // Só quem escolhe um `.xlsx` baixa o leitor.
      const { readSheet } = await import('read-excel-file/browser')
      folha = await readSheet(bytes)
    } catch {
      throw new ErroDeLeitura('ilegivel')
    }
    return linhasComDados(arquivo.name, folha)
  }

  // Um `.csv` de verdade é texto: zip renomeado ou arquivo com byte nulo não é planilha.
  const texto = decodificarTexto(bytes)
  if (ehZip(bytes) || texto.includes('\u0000')) throw new ErroDeLeitura('ilegivel')
  return linhasComDados(arquivo.name, lerCsv(texto))
}
