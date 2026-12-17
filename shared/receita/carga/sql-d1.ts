// SQL que a carga mensal manda ao D1 da Receita (docs/receita-carga.md). Puro: monta texto, não
// executa nada. Quem executa é `scripts/receita/carregar.ts`, pelo wrangler.
//
// A troca é atômica: a carga cria `empresas_nova`, `municipios_nova` e `cnaes_nova` com o mesmo
// formato das tabelas vivas (lido do próprio banco, então segue as migrations), importa os pedaços
// nelas, confere o volume e só então renomeia as seis tabelas num único arquivo importado (o D1
// aplica o arquivo inteiro ou nada). A base anterior fica em `*_anterior` até a carga seguinte.
//
// Sem importações em tempo de execução: o script da VPS carrega este arquivo direto com o Node.

/** As tabelas que a carga troca, na ordem em que são importadas. */
export const TABELAS_DA_CARGA = ['empresas', 'municipios', 'cnaes'] as const
export type TabelaDaCarga = (typeof TABELAS_DA_CARGA)[number]

/** Colunas que a carga preenche, na ordem dos valores dos inserts. */
export const COLUNAS: Record<TabelaDaCarga, readonly string[]> = {
  empresas: [
    'cnpj',
    'nome_fantasia',
    'razao_social',
    'primeiro_nome_titular',
    'cnae',
    'municipio',
    'bairro',
    'aberta_em',
    'telefone_1',
    'telefone_2',
    'tem_celular',
    'porte',
    'natureza',
    'mei',
  ],
  municipios: ['codigo', 'nome', 'uf', 'nome_normalizado'],
  cnaes: ['codigo', 'descricao'],
}

/**
 * Tamanho máximo de cada instrução. O limite do D1 é 100 KB por instrução; a folga cobre a conta
 * em bytes UTF-8 com acentos.
 */
export const BYTES_POR_INSTRUCAO = 90_000

export type Valor = string | number | boolean | null

/** Valor como literal do SQLite. Texto perde caracteres de controle e dobra as aspas. */
export function literal(v: Valor): string {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'boolean') return v ? '1' : '0'
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`Número inválido no recorte: ${v}`)
    return String(Math.trunc(v))
  }
  return `'${v.replace(/[\u0000-\u001f\u007f]/g, ' ').replaceAll("'", "''")}'`
}

const bytes = (texto: string) => new TextEncoder().encode(texto).length

/**
 * Junta linhas em `INSERT OR REPLACE` de várias linhas, cada um abaixo de `BYTES_POR_INSTRUCAO`.
 * `OR REPLACE` deixa repetir um pedaço sem erro de chave (a importação de um pedaço é atômica,
 * mas o wrangler pode cair depois de o D1 aplicar).
 */
export class AcumuladorDeInserts {
  private valores: string[] = []
  private tamanho = 0
  private readonly cabecalho: string
  private readonly limite: number

  // Sem propriedades no construtor: o Node só apaga tipos, não transforma código.
  constructor(tabela: string, colunas: readonly string[], limite = BYTES_POR_INSTRUCAO) {
    this.cabecalho = `INSERT OR REPLACE INTO ${tabela} (${colunas.join(', ')}) VALUES `
    this.limite = limite - bytes(this.cabecalho) - 1
  }

  /** Acrescenta uma linha. Devolve a instrução fechada quando a linha não coube nela. */
  acrescentar(linha: readonly Valor[]): string | null {
    const tupla = `(${linha.map(literal).join(', ')})`
    const tamanhoDaTupla = bytes(tupla) + 1
    if (tamanhoDaTupla > this.limite) {
      throw new Error('Uma linha do recorte não cabe numa instrução do D1.')
    }
    let fechada: string | null = null
    if (this.valores.length && this.tamanho + tamanhoDaTupla > this.limite) {
      fechada = this.fechar()
    }
    this.valores.push(tupla)
    this.tamanho += tamanhoDaTupla
    return fechada
  }

  /** Fecha a instrução em andamento (ou null, se vazia). */
  fechar(): string | null {
    if (!this.valores.length) return null
    const instrucao = `${this.cabecalho}${this.valores.join(',')};`
    this.valores = []
    this.tamanho = 0
    return instrucao
  }
}

const IDENTIFICADOR = '[`"]?([A-Za-z_][A-Za-z0-9_]*)[`"]?'

/** `CREATE TABLE` da tabela viva reescrito para a tabela nova. */
export function ddlDaTabelaNova(ddlDaTabela: string, tabela: string, nova: string): string {
  const re = new RegExp(`^\\s*CREATE TABLE\\s+${IDENTIFICADOR}`, 'i')
  const m = re.exec(ddlDaTabela)
  if (!m || m[1] !== tabela) throw new Error(`DDL inesperado da tabela ${tabela}.`)
  return `${ddlDaTabela.trim().replace(re, `CREATE TABLE \`${nova}\``)};`
}

/**
 * `CREATE INDEX` de um índice da tabela viva reescrito para a tabela nova. O SQLite mantém o nome
 * do índice ao renomear a tabela, e o nome é único no banco: por isso o índice novo leva o sufixo
 * da carga (`_c<id>`), trocando o de uma carga anterior, se houver.
 */
export function ddlDoIndiceNovo(
  ddlDoIndice: string,
  tabela: string,
  nova: string,
  cargaId: number,
): string {
  const re = new RegExp(
    `^\\s*CREATE\\s+(UNIQUE\\s+)?INDEX\\s+(IF NOT EXISTS\\s+)?${IDENTIFICADOR}\\s+ON\\s+${IDENTIFICADOR}`,
    'i',
  )
  const m = re.exec(ddlDoIndice)
  if (!m || m[4] !== tabela) throw new Error(`DDL inesperado de índice da tabela ${tabela}.`)
  const nome = `${m[3].replace(/_c[0-9]+$/, '')}_c${cargaId}`
  return `${ddlDoIndice.trim().replace(re, `CREATE ${m[1] ?? ''}INDEX \`${nome}\` ON \`${nova}\``)};`
}

/** Apaga as sobras de uma carga anterior (tabelas novas e a base de dois meses atrás). */
export function sqlDeLimpeza(): string {
  return TABELAS_DA_CARGA.flatMap((t) => [
    `DROP TABLE IF EXISTS ${t}_nova;`,
    `DROP TABLE IF EXISTS ${t}_anterior;`,
  ]).join('\n')
}

/** Apaga só as tabelas novas (carga que falhou ou foi recusada). A base viva não muda. */
export function sqlDeDescarte(): string {
  return TABELAS_DA_CARGA.map((t) => `DROP TABLE IF EXISTS ${t}_nova;`).join('\n')
}

export interface FimDaCarga {
  cargaId: number
  fimEm: number
  totalDeEmpresas: number
  telefonesDeContadorRemovidos: number
}

/**
 * A troca, num arquivo só: a viva vira `_anterior`, a nova vira a viva, e a carga fica `ok`. O D1
 * importa o arquivo inteiro ou nada, então a busca nunca vê uma base pela metade.
 */
export function sqlDaTroca(fim: FimDaCarga): string {
  return [
    ...TABELAS_DA_CARGA.flatMap((t) => [
      `ALTER TABLE ${t} RENAME TO ${t}_anterior;`,
      `ALTER TABLE ${t}_nova RENAME TO ${t};`,
    ]),
    `UPDATE cargas SET resultado = 'ok', fim_em = ${literal(fim.fimEm)}, total_de_empresas = ${literal(fim.totalDeEmpresas)}, telefones_de_contador_removidos = ${literal(fim.telefonesDeContadorRemovidos)}, falha = NULL WHERE id = ${literal(fim.cargaId)};`,
  ].join('\n')
}

export type DecisaoDeVolume = { aceita: true } | { aceita: false; motivo: string }

/**
 * R1.8: com menos da metade das empresas da última carga `ok` do mesmo banco, a troca não
 * acontece. Na primeira carga (sem anterior) a regra não se aplica. Recorte vazio nunca entra.
 */
export function decidirVolume(total: number, anterior: number | null): DecisaoDeVolume {
  if (total <= 0) return { aceita: false, motivo: 'O recorte veio sem empresas.' }
  if (anterior !== null && total * 2 < anterior) {
    return {
      aceita: false,
      motivo: `Volume caiu para ${total} empresas, menos da metade das ${anterior} da carga anterior.`,
    }
  }
  return { aceita: true }
}
