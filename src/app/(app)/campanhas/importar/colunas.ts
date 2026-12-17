// Regras da tela de importar planilha (melhorias do feedback, tema 7, itens 3 e 6): o palpite de
// qual coluna é o quê, as linhas que o navegador manda e o que a tela diz de quem ficou de fora. A
// conferência usa as mesmas regras puras do servidor (`shared/planilha/importacao.ts`), que confere
// tudo de novo ao receber.
import {
  CABECALHOS_SUGERIDOS,
  COLUNAS_DA_IMPORTACAO,
  LIMITES_DA_IMPORTACAO,
  type ColunaDaImportacao,
  type GrupoForaDaImportacao,
  type LinhaDaPlanilha,
  type ResumoDaImportacao,
} from '@shared/contratos/planilha'
import { extrairTelefones, normalizarTelefone, tipoDoTelefone } from '@shared/places/telefone'
import { limparCampo, separarLinhas, type EmpresaDaPlanilha } from '@shared/planilha/importacao'
import type { PlanilhaLida } from './leitura'

/** Qual coluna da planilha (pelo índice) é cada campo. `null`: a planilha não tem. */
export type MapaDeColunas = Record<ColunaDaImportacao, number | null>

export const MAPA_VAZIO: MapaDeColunas = {
  nome: null,
  telefone: null,
  cidade: null,
  ramo: null,
  observacao: null,
}

/** Título de coluna sem acento, sem caixa e sem pontuação, para comparar com as sugestões. */
function semEnfeite(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Palpite de qual coluna é cada campo, pelos títulos. Primeiro o título igual a uma sugestão
 * ("Telefone", "Razão social"); depois o que contém uma ("Telefone 1", "Nome da cidade"), ficando
 * com o campo da sugestão mais comprida ("Nome da cidade" é cidade, não nome). Cada coluna serve a
 * um campo só. O usuário confirma antes de importar.
 */
export function palpiteDasColunas(titulos: readonly string[]): MapaDeColunas {
  const mapa: MapaDeColunas = { ...MAPA_VAZIO }
  const limpos = titulos.map(semEnfeite)
  const usadas = new Set<number>()
  const ligar = (campo: ColunaDaImportacao, coluna: number) => {
    mapa[campo] = coluna
    usadas.add(coluna)
  }

  // As sugestões estão em ordem de certeza: "Telefone" ganha de "Contato" quando há os dois.
  for (const campo of COLUNAS_DA_IMPORTACAO) {
    for (const sugestao of CABECALHOS_SUGERIDOS[campo]) {
      const coluna = limpos.findIndex((titulo, i) => !usadas.has(i) && titulo === sugestao)
      if (coluna < 0) continue
      ligar(campo, coluna)
      break
    }
  }

  limpos.forEach((titulo, coluna) => {
    if (usadas.has(coluna) || !titulo) return
    const palavras = ` ${titulo} `
    let melhor: { campo: ColunaDaImportacao; tamanho: number } | null = null
    for (const campo of COLUNAS_DA_IMPORTACAO) {
      if (mapa[campo] !== null) continue
      for (const sugestao of CABECALHOS_SUGERIDOS[campo]) {
        if (palavras.includes(` ${sugestao} `) && sugestao.length > (melhor?.tamanho ?? 0)) {
          melhor = { campo, tamanho: sugestao.length }
        }
      }
    }
    if (melhor) ligar(melhor.campo, coluna)
  })
  return mapa
}

/** A primeira linha já parece uma empresa (tem um telefone): a planilha veio sem títulos. */
export function pareceSemTitulos(primeiraLinha: readonly string[]): boolean {
  return primeiraLinha.some((celula) => normalizarTelefone(celula) !== null)
}

/** "Coluna A", "Coluna B"… "Coluna AA", como na planilha. */
function letraDaColuna(indice: number): string {
  let letras = ''
  for (let n = indice + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letras = String.fromCharCode(65 + ((n - 1) % 26)) + letras
  }
  return `Coluna ${letras}`
}

/** O nome de cada coluna no seletor: o título dela ou, sem título, a letra. */
export function nomesDasColunas(planilha: PlanilhaLida, semTitulos: boolean): string[] {
  return Array.from({ length: planilha.colunas }, (_, i) => {
    const titulo = semTitulos ? '' : (planilha.linhas[0]?.[i] ?? '')
    return titulo || letraDaColuna(i)
  })
}

/** As linhas de empresa da planilha (sem a dos títulos), cada uma com o seu número. */
function linhasDeEmpresa(
  planilha: PlanilhaLida,
  semTitulos: boolean,
): { celulas: string[]; numero: number }[] {
  const pular = semTitulos ? 0 : 1
  return planilha.linhas
    .slice(pular)
    .map((celulas, i) => ({ celulas, numero: planilha.numeros[i + pular] ?? i + pular + 1 }))
}

/** Quantas empresas a planilha tem (linhas com dados, sem a dos títulos). */
export function empresasNaPlanilha(planilha: PlanilhaLida, semTitulos: boolean): number {
  return Math.max(0, planilha.linhas.length - (semTitulos ? 0 : 1))
}

/** O que há nas primeiras linhas de uma coluna, para a pessoa conferir a escolha. */
export function exemplosDaColuna(
  planilha: PlanilhaLida,
  coluna: number,
  semTitulos: boolean,
  quantos = 3,
): string[] {
  const exemplos: string[] = []
  for (const { celulas } of linhasDeEmpresa(planilha, semTitulos)) {
    const valor = celulas[coluna] ?? ''
    if (!valor || exemplos.includes(valor)) continue
    exemplos.push(valor.length > 32 ? `${valor.slice(0, 31)}…` : valor)
    if (exemplos.length === quantos) break
  }
  return exemplos
}

/**
 * O telefone da célula como vai ao servidor. Célula com dois números ("3333-4444 / 98765-4321")
 * manda o primeiro celular (ou o primeiro que valer); o resto vai como está, e a conferência diz
 * que não é um número válido.
 */
function telefoneDaCelula(celula: string): string {
  const achados = extrairTelefones(celula)
  const escolhido = achados.find((t) => tipoDoTelefone(t) === 'celular') ?? achados[0]
  return escolhido ?? limparCampo(celula, LIMITES_DA_IMPORTACAO.telefone) ?? ''
}

export interface LinhasMontadas {
  /** As linhas que vão ao servidor: todas as que têm o nome da empresa. */
  linhas: LinhaDaPlanilha[]
  /** Números das linhas sem o nome da empresa: ficam de fora já aqui (o servidor as recusaria). */
  semNome: number[]
}

/** Monta as linhas do pedido com as colunas escolhidas, cortando cada campo no limite. */
export function montarLinhas(
  planilha: PlanilhaLida,
  mapa: MapaDeColunas,
  semTitulos: boolean,
): LinhasMontadas {
  const linhas: LinhaDaPlanilha[] = []
  const semNome: number[] = []
  const campo = (celulas: string[], qual: ColunaDaImportacao) =>
    mapa[qual] === null ? null : limparCampo(celulas[mapa[qual]], LIMITES_DA_IMPORTACAO[qual])
  for (const { celulas, numero } of linhasDeEmpresa(planilha, semTitulos)) {
    const nome = campo(celulas, 'nome')
    if (!nome) {
      semNome.push(numero)
      continue
    }
    linhas.push({
      linha: numero,
      nome,
      telefone: mapa.telefone === null ? '' : telefoneDaCelula(celulas[mapa.telefone] ?? ''),
      cidade: campo(celulas, 'cidade'),
      ramo: campo(celulas, 'ramo'),
      observacao: campo(celulas, 'observacao'),
    })
  }
  return { linhas, semNome }
}

/** Por que uma linha fica de fora, como a tela conta (mais fino que os grupos do servidor). */
export type MotivoDeFora =
  'ja_na_conta' | 'telefone_invalido' | 'repetida_na_planilha' | 'sem_nome' | 'indisponivel'

/** Na ordem em que a tela lista. */
export const MOTIVOS_DE_FORA: readonly MotivoDeFora[] = [
  'ja_na_conta',
  'telefone_invalido',
  'repetida_na_planilha',
  'sem_nome',
  'indisponivel',
]

/** "14 com telefone que não é um número válido": o que vem depois do número. */
export const TEXTO_DO_MOTIVO: Record<MotivoDeFora, { uma: string; varias: string }> = {
  ja_na_conta: { uma: 'você já tinha na conta', varias: 'você já tinha na conta' },
  telefone_invalido: {
    uma: 'com telefone que não é um número válido',
    varias: 'com telefone que não é um número válido',
  },
  repetida_na_planilha: { uma: 'repetida na planilha', varias: 'repetidas na planilha' },
  sem_nome: { uma: 'sem o nome da empresa', varias: 'sem o nome da empresa' },
  // De propósito sem o porquê: não se expõe a trava de outra conta (tema 7, item 6).
  indisponivel: {
    uma: 'não está disponível para você abordar',
    varias: 'não estão disponíveis para você abordar',
  },
}

export interface LinhaDeFora {
  linha: number
  motivo: MotivoDeFora
  /** Nome da empresa, quando a linha tem. */
  nome: string | null
  /** O detalhe que ajuda a corrigir na planilha ("3322-11", "mesmo telefone da linha 9"). */
  detalhe: string | null
}

export interface Conferencia {
  /** As que passaram nas regras do navegador (o servidor ainda tira as que já estão na conta). */
  prontas: EmpresaDaPlanilha[]
  deFora: LinhaDeFora[]
}

/** A conferência antes de importar: quem está pronta e quem fica de fora, com o porquê. */
export function conferir({ linhas, semNome }: LinhasMontadas): Conferencia {
  const { empresas, deFora } = separarLinhas(linhas)
  const porLinha = new Map(linhas.map((linha) => [linha.linha, linha]))
  const primeiraDoTelefone = new Map(empresas.map((empresa) => [empresa.telefone, empresa.linha]))
  const lista: LinhaDeFora[] = deFora.map(({ linha, grupo }) => {
    const dados = porLinha.get(linha)
    const nome = dados?.nome ?? null
    if (grupo === 'repetida') {
      const normalizado = dados ? normalizarTelefone(dados.telefone) : null
      const primeira = normalizado ? primeiraDoTelefone.get(normalizado) : undefined
      return {
        linha,
        motivo: 'repetida_na_planilha',
        nome,
        detalhe: primeira ? `mesmo telefone da linha ${primeira}` : null,
      }
    }
    return {
      linha,
      motivo: 'telefone_invalido',
      nome,
      detalhe: dados?.telefone ? dados.telefone : 'sem telefone',
    }
  })
  for (const linha of semNome) lista.push({ linha, motivo: 'sem_nome', nome: null, detalhe: null })
  return { prontas: empresas, deFora: lista.sort((a, b) => a.linha - b.linha) }
}

const MOTIVO_DO_GRUPO: Record<GrupoForaDaImportacao, MotivoDeFora> = {
  telefone_invalido: 'telefone_invalido',
  repetida: 'ja_na_conta',
  indisponivel: 'indisponivel',
}

/**
 * Quem ficou de fora no resultado: o que o servidor devolveu, mais as linhas sem nome (que nem
 * foram enviadas). "Repetida" do servidor é a repetida dentro da planilha, que a conferência já
 * tinha visto, ou a que a conta já tinha: a tela diz qual das duas.
 */
export function deForaNoResultado(
  resumo: Pick<ResumoDaImportacao, 'linhasDeFora'>,
  conferencia: Conferencia,
  linhas: readonly LinhaDaPlanilha[],
): LinhaDeFora[] {
  const jaVistas = new Map(conferencia.deFora.map((item) => [item.linha, item]))
  const porLinha = new Map(linhas.map((linha) => [linha.linha, linha]))
  const doServidor = resumo.linhasDeFora.map(({ linha, grupo }): LinhaDeFora => {
    const vista = jaVistas.get(linha)
    if (vista && vista.motivo !== 'sem_nome') return vista
    return {
      linha,
      motivo: MOTIVO_DO_GRUPO[grupo],
      nome: porLinha.get(linha)?.nome ?? null,
      detalhe: null,
    }
  })
  const semNome = conferencia.deFora.filter((item) => item.motivo === 'sem_nome')
  return [...doServidor, ...semNome].sort((a, b) => a.linha - b.linha)
}

/** Quantas linhas por motivo, na ordem da tela, só os motivos que apareceram. */
export function contarPorMotivo(
  deFora: readonly LinhaDeFora[],
): { motivo: MotivoDeFora; quantas: number; texto: string }[] {
  return MOTIVOS_DE_FORA.map((motivo) => {
    const quantas = deFora.filter((item) => item.motivo === motivo).length
    const { uma, varias } = TEXTO_DO_MOTIVO[motivo]
    return { motivo, quantas, texto: quantas === 1 ? uma : varias }
  }).filter((item) => item.quantas > 0)
}

/** O nome sugerido da campanha: o do arquivo, sem a extensão e sem traços. */
export function nomeSugeridoDaCampanha(nomeDoArquivo: string): string {
  const semExtensao = nomeDoArquivo.replace(/\.(csv|xlsx)$/i, '')
  const limpo = semExtensao.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (limpo || 'Planilha importada').slice(0, 80).trim()
}
