// Regras puras da importação de planilha (melhorias do feedback, tema 7, itens 3, 5 e 6), sem banco:
// o que o servidor confere de novo nas linhas que o navegador mandou. As travas que dependem do
// banco (já na conta, bloqueio, reserva, ocultos e número de vendedor) ficam no repositório
// (`shared/db/repos/importacao/`), que usa estas funções antes e depois de consultar.
import {
  GRUPOS_FORA_DA_IMPORTACAO,
  LIMITES_DA_IMPORTACAO,
  MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA,
  type GrupoForaDaImportacao,
  type LinhaDaPlanilha,
  type ResumoDaImportacao,
} from '../contratos/planilha'
import { normalizarTelefone } from '../places/telefone'

/** Linha que passou nas regras puras: telefone normalizado e campos limpos. */
export interface EmpresaDaPlanilha {
  linha: number
  nome: string
  /** Só dígitos, com DDI (`normalizarTelefone`): celular ou fixo, como na busca do Google. */
  telefone: string
  cidade: string | null
  ramo: string | null
  observacao: string | null
}

export interface LinhaDeFora {
  linha: number
  grupo: GrupoForaDaImportacao
}

/** Texto sem espaços repetidos nem nas pontas, cortado no limite; vazio vira `null`. */
export function limparCampo(valor: string | null | undefined, limite: number): string | null {
  const limpo = (valor ?? '').replace(/\s+/g, ' ').trim().slice(0, limite).trim()
  return limpo || null
}

/**
 * Separa as linhas da planilha: as que seguem para as travas do banco (telefone normalizado, sem
 * repetir) e as que já ficam de fora (`telefone_invalido` ou `repetida` dentro da planilha). A
 * primeira ocorrência de um número fica; as seguintes são `repetida`. A linha sem nome ou sem
 * telefone conta como `telefone_invalido` quando não tem telefone, e quem chama recusa as sem nome
 * antes (o esquema do pedido).
 */
export function separarLinhas(linhas: readonly LinhaDaPlanilha[]): {
  empresas: EmpresaDaPlanilha[]
  deFora: LinhaDeFora[]
} {
  const empresas: EmpresaDaPlanilha[] = []
  const deFora: LinhaDeFora[] = []
  const vistos = new Set<string>()
  for (const linha of linhas) {
    const nome = limparCampo(linha.nome, LIMITES_DA_IMPORTACAO.nome)
    const bruto = limparCampo(linha.telefone, LIMITES_DA_IMPORTACAO.telefone)
    const telefone = bruto ? normalizarTelefone(bruto) : null
    if (!nome || !telefone) {
      deFora.push({ linha: linha.linha, grupo: 'telefone_invalido' })
      continue
    }
    if (vistos.has(telefone)) {
      deFora.push({ linha: linha.linha, grupo: 'repetida' })
      continue
    }
    vistos.add(telefone)
    empresas.push({
      linha: linha.linha,
      nome,
      telefone,
      cidade: limparCampo(linha.cidade, LIMITES_DA_IMPORTACAO.cidade),
      ramo: limparCampo(linha.ramo, LIMITES_DA_IMPORTACAO.ramo),
      observacao: limparCampo(linha.observacao, LIMITES_DA_IMPORTACAO.observacao),
    })
  }
  return { empresas, deFora }
}

/**
 * Quantas empresas ainda cabem na fila de importadas da conta (tema 7, item 5). A importação que
 * passaria do teto é recusada inteira: a tela pede para esperar a fila andar.
 */
export function cabemNaFilaDeImportadas(esperando: number): number {
  return Math.max(0, MAXIMO_DE_IMPORTADAS_ESPERANDO_POR_CONTA - esperando)
}

/** Monta o resumo da importação: entraram e de fora por grupo, na ordem das linhas. */
export function resumir(
  campanhaId: string | null,
  entraram: number,
  deFora: readonly LinhaDeFora[],
): ResumoDaImportacao {
  const foraPorGrupo = Object.fromEntries(GRUPOS_FORA_DA_IMPORTACAO.map((g) => [g, 0])) as Record<
    GrupoForaDaImportacao,
    number
  >
  for (const { grupo } of deFora) foraPorGrupo[grupo] += 1
  return {
    campanhaId,
    entraram,
    foraPorGrupo,
    linhasDeFora: [...deFora].sort((a, b) => a.linha - b.linha),
  }
}
