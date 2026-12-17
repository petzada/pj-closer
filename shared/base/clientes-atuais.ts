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

/** Colunas que a pessoa liga às da planilha. Obrigatória: CNPJ ou telefone (ao menos um). */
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
  /** Em minúsculas. Ainda não gravado nem comparado (coluna na issue serial #124). */
  email: string | null
}

export const MOTIVOS_DO_CLIENTE_DE_FORA = ['sem_cnpj_nem_telefone', 'repetido'] as const
export type MotivoDoClienteDeFora = (typeof MOTIVOS_DO_CLIENTE_DE_FORA)[number]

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
      deFora.push({ linha: linha.linha, motivo: 'sem_cnpj_nem_telefone' })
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
