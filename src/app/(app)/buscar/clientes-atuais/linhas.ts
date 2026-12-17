// Regras da tela de importar clientes atuais (mockup `design/telas/clientes-atuais.html`, quadros 02
// e 03): as linhas que o navegador manda com as colunas escolhidas e a prévia do que entra. A prévia
// usa as mesmas regras puras do servidor (`separarClientesAtuais`), que confere tudo de novo.
import {
  COLUNAS_DOS_CLIENTES_ATUAIS,
  LIMITES_DOS_CLIENTES_ATUAIS,
  separarClientesAtuais,
  type ColunaDosClientesAtuais,
  type LinhaDeClienteAtual,
  type MotivoDoClienteDeFora,
} from '@shared/base/clientes-atuais'
import { lerCnpj } from '@shared/conta/cnpj'
import { normalizarTelefone } from '@shared/places/telefone'
import type { PlanilhaLida } from '@/app/(app)/campanhas/importar/leitura'

/** Qual coluna da planilha (pelo índice) é cada campo. `null`: a planilha não tem. */
export type MapaDosClientes = Record<ColunaDosClientesAtuais, number | null>

/**
 * A primeira linha já parece um cliente (tem CNPJ ou telefone válido): a planilha veio sem
 * títulos.
 */
export function semTitulosNaPlanilha(primeiraLinha: readonly string[]): boolean {
  return primeiraLinha.some(
    (celula) => lerCnpj(celula) !== null || normalizarTelefone(celula) !== null,
  )
}

/** As linhas de cliente da planilha (sem a dos títulos), cada uma com o seu número. */
function linhasDeCliente(planilha: PlanilhaLida, semTitulos: boolean) {
  const pular = semTitulos ? 0 : 1
  return planilha.linhas
    .slice(pular)
    .map((celulas, i) => ({ celulas, numero: planilha.numeros[i + pular] ?? i + pular + 1 }))
}

/** Quantas linhas de cliente a planilha tem. */
export function clientesNaPlanilha(planilha: PlanilhaLida, semTitulos: boolean): number {
  return Math.max(0, planilha.linhas.length - (semTitulos ? 0 : 1))
}

/** Monta as linhas do pedido com as colunas escolhidas, cortando cada célula no limite. */
export function montarLinhasDosClientes(
  planilha: PlanilhaLida,
  mapa: MapaDosClientes,
  semTitulos: boolean,
): LinhaDeClienteAtual[] {
  return linhasDeCliente(planilha, semTitulos).map(({ celulas, numero }) => {
    const linha: LinhaDeClienteAtual = { linha: numero }
    for (const campo of COLUNAS_DOS_CLIENTES_ATUAIS) {
      const coluna = mapa[campo]
      const valor = coluna === null ? '' : (celulas[coluna] ?? '').trim()
      if (valor) linha[campo] = valor.slice(0, LIMITES_DOS_CLIENTES_ATUAIS[campo])
    }
    return linha
  })
}

export interface PreviaDosClientes {
  aceitas: number
  porMotivo: Record<MotivoDoClienteDeFora, number>
  /** As linhas de fora, na ordem da planilha, com o nome (ou o que houver) para a pessoa achar. */
  deFora: { linha: number; motivo: MotivoDoClienteDeFora; nome: string }[]
}

/** O que a importação faria com estas linhas, pelas mesmas regras do servidor. */
export function previaDosClientes(linhas: readonly LinhaDeClienteAtual[]): PreviaDosClientes {
  const { clientes, deFora } = separarClientesAtuais(linhas)
  const porLinha = new Map(linhas.map((linha) => [linha.linha, linha]))
  const porMotivo: PreviaDosClientes['porMotivo'] = { cnpj_invalido: 0, sem_chave: 0, repetido: 0 }
  for (const { motivo } of deFora) porMotivo[motivo] += 1
  return {
    aceitas: clientes.length,
    porMotivo,
    deFora: deFora.map(({ linha, motivo }) => {
      const original = porLinha.get(linha)
      return {
        linha,
        motivo,
        nome: original?.nome ?? original?.cnpj ?? original?.telefone ?? original?.email ?? '',
      }
    }),
  }
}
