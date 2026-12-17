// Clientes atuais da conta (RF13): a conta importa a lista de quem já é cliente para o agente nunca
// abordá-los. Cada cliente vira uma empresa oculta da conta (`empresas_ocultas`, motivo
// `cliente_da_conta`): some da busca (Google e Receita), da fila e da contagem do ICP, só nesta
// conta.
//
// A planilha (`.csv` ou `.xlsx`) é lida só no navegador, pelo mesmo leitor da importação de
// empresas (`src/app/(app)/campanhas/importar/leitura.ts`): o servidor recebe as linhas já
// separadas e confere tudo de novo com as regras puras daqui (o navegador pode mentir).
//
// Um cliente precisa de CNPJ válido ou telefone brasileiro: é por eles que a busca e a fila o
// reconhecem. O e-mail também vai suprimir (decisão do fundador): ele já vem normalizado no
// contrato, mas só é gravado e comparado quando `empresas_ocultas` ganhar a coluna (issue serial
// #124). Até lá, a linha só com e-mail fica de fora.
import { lerCnpj } from '../conta/cnpj'
import { emailDoContato } from './contador'
import { normalizarTelefone } from '../places/telefone'

/** Colunas que a pessoa liga às da planilha. Precisa de CNPJ ou telefone (ao menos um). */
export const COLUNAS_DOS_CLIENTES_ATUAIS = ['nome', 'cnpj', 'telefone', 'email'] as const
export type ColunaDosClientesAtuais = (typeof COLUNAS_DOS_CLIENTES_ATUAIS)[number]

/** Cabeçalhos que sugerem cada coluna (sem acento, sem caixa). A pessoa confirma. */
export const CABECALHOS_DOS_CLIENTES_ATUAIS: Record<ColunaDosClientesAtuais, readonly string[]> = {
  nome: ['nome', 'empresa', 'cliente', 'razao social', 'nome fantasia'],
  cnpj: ['cnpj', 'cnpj do cliente', 'documento'],
  telefone: ['telefone', 'whatsapp', 'celular', 'fone', 'tel', 'contato'],
  email: ['email', 'e-mail', 'e mail', 'correio eletronico'],
}

/** Clientes por importação. A planilha lida no navegador tem no máximo 5 MB. */
export const MAXIMO_DE_CLIENTES_POR_IMPORTACAO = 5_000
/**
 * Linhas por pedido do navegador: a planilha de até 5.000 vai em partes, para cada pedido caber no
 * limite de consultas de uma invocação do Worker.
 */
export const CLIENTES_POR_PEDIDO = 500
/** Tamanho do nome guardado (o resto é cortado). */
export const TAMANHO_DO_NOME_DO_CLIENTE = 200

/** Uma linha como o navegador manda, já com as colunas ligadas. */
export interface LinhaDeClienteAtual {
  /** Número da linha na planilha, para apontar o problema. */
  linha: number
  nome?: string | null
  cnpj?: string | null
  telefone?: string | null
  email?: string | null
}

export interface ClienteAtual {
  linha: number
  nome: string
  cnpj: string | null
  /** Só dígitos, com DDI (`normalizarTelefone`). */
  telefone: string | null
  /** Em minúsculas. Gravado em `empresas_ocultas.email` e comparado com o e-mail do lead. */
  email: string | null
}

export const MOTIVOS_DO_CLIENTE_DE_FORA = ['cnpj_invalido', 'sem_chave', 'repetido'] as const
/**
 * Por que a linha fica de fora: `cnpj_invalido` (tem CNPJ, mas não vale, e nenhuma outra chave),
 * `sem_chave` (sem CNPJ válido nem telefone do Brasil) ou `repetido` (repete uma linha anterior).
 */
export type MotivoDoClienteDeFora = (typeof MOTIVOS_DO_CLIENTE_DE_FORA)[number]

/** Como a prévia mostra cada motivo (`design/telas/clientes-atuais.html`, quadro 03). */
export const TEXTO_DO_MOTIVO_DO_CLIENTE: Record<MotivoDoClienteDeFora, string> = {
  cnpj_invalido: 'CNPJ incompleto',
  // TODO(#124): com a coluna de e-mail, "sem CNPJ, telefone nem e-mail".
  sem_chave: 'sem CNPJ nem telefone',
  repetido: 'repetida',
}

/** Tamanho máximo de cada célula no pedido (o que passar disso é recusado). */
export const LIMITES_DOS_CLIENTES_ATUAIS: Record<ColunaDosClientesAtuais, number> = {
  nome: 300,
  cnpj: 40,
  telefone: 60,
  email: 254,
}

/** Título de coluna sem acento, sem caixa e sem pontuação. */
function semEnfeite(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Palpite de qual coluna da planilha é cada campo, pelos títulos: primeiro o título igual a uma
 * sugestão, depois o que contém uma. Cada coluna serve a um campo só. A pessoa confere.
 */
export function palpiteDasColunasDosClientes(
  titulos: readonly string[],
): Record<ColunaDosClientesAtuais, number | null> {
  const mapa: Record<ColunaDosClientesAtuais, number | null> = {
    nome: null,
    cnpj: null,
    telefone: null,
    email: null,
  }
  const limpos = titulos.map(semEnfeite)
  const usadas = new Set<number>()
  const sugestoes = (campo: ColunaDosClientesAtuais) =>
    CABECALHOS_DOS_CLIENTES_ATUAIS[campo].map(semEnfeite)
  for (const exato of [true, false]) {
    for (const campo of COLUNAS_DOS_CLIENTES_ATUAIS) {
      if (mapa[campo] !== null) continue
      const coluna = limpos.findIndex(
        (titulo, i) =>
          !usadas.has(i) &&
          !!titulo &&
          sugestoes(campo).some((s) => (exato ? titulo === s : ` ${titulo} `.includes(` ${s} `))),
      )
      if (coluna < 0) continue
      mapa[campo] = coluna
      usadas.add(coluna)
    }
  }
  return mapa
}

/**
 * Separa as linhas: os clientes que seguem (CNPJ válido ou telefone brasileiro, normalizados) e as
 * linhas de fora. O CNPJ ou telefone inválido é ignorado se o outro servir. Linha que repete o CNPJ
 * ou o telefone de uma anterior é `repetido`. Sem nome, fica "Cliente". Mais de
 * `MAXIMO_DE_CLIENTES_POR_IMPORTACAO` linhas lança `RangeError`.
 */
export function separarClientesAtuais(linhas: readonly LinhaDeClienteAtual[]): {
  clientes: ClienteAtual[]
  deFora: { linha: number; motivo: MotivoDoClienteDeFora }[]
} {
  // O navegador já recusa, mas o pedido pode mentir: o servidor recusa de novo.
  if (linhas.length > MAXIMO_DE_CLIENTES_POR_IMPORTACAO) {
    throw new RangeError(
      `Importação com mais de ${MAXIMO_DE_CLIENTES_POR_IMPORTACAO} clientes: divida a planilha.`,
    )
  }
  const clientes: ClienteAtual[] = []
  const deFora: { linha: number; motivo: MotivoDoClienteDeFora }[] = []
  const cnpjsVistos = new Set<string>()
  const telefonesVistos = new Set<string>()
  for (const linha of linhas) {
    const cnpj = lerCnpj(linha.cnpj)
    const telefone = linha.telefone ? normalizarTelefone(linha.telefone) : null
    const email = emailDoContato(linha.email)
    if (!cnpj && !telefone) {
      const temCnpj = !!linha.cnpj?.trim()
      deFora.push({ linha: linha.linha, motivo: temCnpj ? 'cnpj_invalido' : 'sem_chave' })
      continue
    }
    if ((cnpj && cnpjsVistos.has(cnpj)) || (telefone && telefonesVistos.has(telefone))) {
      deFora.push({ linha: linha.linha, motivo: 'repetido' })
      continue
    }
    if (cnpj) cnpjsVistos.add(cnpj)
    if (telefone) telefonesVistos.add(telefone)
    const nome =
      (linha.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, TAMANHO_DO_NOME_DO_CLIENTE) ||
      'Cliente'
    clientes.push({ linha: linha.linha, nome, cnpj, telefone, email })
  }
  return { clientes, deFora }
}
