// Camada de dados com dono obrigatório por construção.
//
// Ninguém fora de `shared/db/` abre o banco direto (o lint barra). Há quatro portas, e cada uma só
// aceita o tipo de tabela que lhe cabe:
//
// - `daConta(d1, contaId)`: tabelas de cliente. Toda leitura, alteração e remoção sai com
//   `conta_id = ?` embutido, e toda inserção grava a conta do escopo. Não existe forma de consultar
//   uma tabela de cliente por aqui sem informar a conta.
// - `global(d1)`: tabelas sem dono (bloqueio, reserva, cache de verificação, avisos recebidos,
//   rotinas). Não aceita tabela de cliente.
// - `entreContas(d1, motivo)`: leitura e alteração de tabelas de cliente em todas as contas de uma
//   vez. Só para o que é da plataforma por natureza: o agendador que lê as contas com envio vencido,
//   as rotinas de expurgo, o painel administrativo e a entrada de avisos (que chega sem conta e
//   descobre a conta pela conexão). Nunca em rota chamada pelo usuário.
// - `daReceita(d1)`: o banco da Receita (binding `RECEITA`, outro D1), dado público e sem dono.
//   Só leitura: não há método de escrita. Quem escreve nele é a carga mensal, fora dos Workers.
//
// Os métodos devolvem a consulta do Drizzle ainda não executada: dá para encadear `.orderBy()`,
// `.limit()`, `.returning()`, `.onConflictDoNothing()`, usar `await` direto ou juntar várias em
// `lote()` (atômico no D1). O filtro de dono já está aplicado, e o Drizzle não deixa chamar
// `.where()` de novo. Ao juntar outra tabela (`.leftJoin`), junte só pela chave estrangeira da
// tabela principal.
import type { D1Database } from '@cloudflare/workers-types'
import { and, eq, getTableColumns, is, SQL, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { SelectedFields, SQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { IdConta } from '../contratos/conta'
import { abrirBanco, type Banco } from './banco'
import { TABELAS_DE_CONTA, TABELAS_GLOBAIS } from './esquema'
import { TABELAS_DA_RECEITA } from './receita/esquema'

export type TabelaDeConta = (typeof TABELAS_DE_CONTA)[keyof typeof TABELAS_DE_CONTA]
export type TabelaGlobal = (typeof TABELAS_GLOBAIS)[keyof typeof TABELAS_GLOBAIS]
export type TabelaDaReceita = (typeof TABELAS_DA_RECEITA)[keyof typeof TABELAS_DA_RECEITA]

/** Linha lida de uma tabela. */
export type Linha<T extends TabelaDeConta | TabelaGlobal> = T['$inferSelect']
/** Valores para inserir numa tabela de cliente: tudo menos a conta, que vem do escopo. */
export type NovaLinhaDaConta<T extends TabelaDeConta> = Omit<T['$inferInsert'], 'contaId'>
/** Valores para alterar numa tabela de cliente: a conta nunca muda. */
export type AlteracaoDaConta<T extends TabelaDeConta> = Partial<NovaLinhaDaConta<T>>

type Lote = [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]
type Campos = SelectedFields

function comoLista<V>(valor: V | V[]): V[] {
  return Array.isArray(valor) ? valor : [valor]
}

/** Acesso às tabelas de cliente de UMA conta. */
export class EscopoDaConta {
  constructor(
    private readonly banco: Banco,
    readonly contaId: IdConta,
  ) {}

  private doDono(tabela: TabelaDeConta, onde?: SQL): SQL {
    const dono = eq(tabela.contaId, this.contaId)
    return onde ? (and(dono, onde) as SQL) : dono
  }

  /** Linhas da conta em `tabela`. */
  selecionar<T extends TabelaDeConta>(tabela: T, onde?: SQL) {
    return this.banco
      .select()
      .from(tabela as TabelaDeConta)
      .where(this.doDono(tabela, onde))
      .$dynamic() as unknown as ConsultaDeLinhas<T>
  }

  /** Como `selecionar`, escolhendo os campos (inclusive contagens e somas). */
  selecionarCampos<C extends Campos>(campos: C, tabela: TabelaDeConta, onde?: SQL) {
    return this.banco.select(campos).from(tabela).where(this.doDono(tabela, onde))
  }

  /** Primeira linha que casa, ou `null`. */
  async primeiro<T extends TabelaDeConta>(tabela: T, onde?: SQL): Promise<Linha<T> | null> {
    const linhas = await this.banco
      .select()
      .from(tabela as TabelaDeConta)
      .where(this.doDono(tabela, onde))
      .limit(1)
    return (linhas[0] as Linha<T> | undefined) ?? null
  }

  async contar(tabela: TabelaDeConta, onde?: SQL): Promise<number> {
    return this.banco.$count(tabela, this.doDono(tabela, onde))
  }

  /** Insere uma ou mais linhas, sempre na conta do escopo. */
  inserir<T extends TabelaDeConta>(
    tabela: T,
    valores: NovaLinhaDaConta<T> | NovaLinhaDaConta<T>[],
  ) {
    const linhas = comoLista(valores).map((valor) => ({ ...valor, contaId: this.contaId }))
    return this.banco
      .insert(tabela as TabelaDeConta)
      .values(linhas as never) as unknown as InsercaoEm<T>
  }

  /** Altera linhas da conta. Sem `onde`, altera todas as linhas da conta naquela tabela. */
  atualizar<T extends TabelaDeConta>(tabela: T, valores: AlteracaoDaConta<T>, onde?: SQL) {
    // A conta nunca muda numa alteração, mesmo que alguém force o campo.
    const semDono: Record<string, unknown> = { ...valores }
    delete semDono.contaId
    return this.banco
      .update(tabela as TabelaDeConta)
      .set(semDono as never)
      .where(this.doDono(tabela, onde))
  }

  /** Remove linhas da conta. Sem `onde`, remove todas as linhas da conta naquela tabela. */
  apagar(tabela: TabelaDeConta, onde?: SQL) {
    return this.banco.delete(tabela).where(this.doDono(tabela, onde))
  }

  /** Executa várias consultas de uma vez, de forma atômica (ou todas valem, ou nenhuma). */
  lote(consultas: Lote) {
    return this.banco.batch(consultas)
  }
}

/** Acesso às tabelas sem dono. */
export class EscopoGlobal {
  constructor(private readonly banco: Banco) {}

  selecionar<T extends TabelaGlobal>(tabela: T, onde?: SQL) {
    return this.banco
      .select()
      .from(tabela as TabelaGlobal)
      .where(onde)
      .$dynamic() as unknown as ConsultaDeLinhas<T>
  }

  selecionarCampos<C extends Campos>(campos: C, tabela: TabelaGlobal, onde?: SQL) {
    return this.banco.select(campos).from(tabela).where(onde)
  }

  async primeiro<T extends TabelaGlobal>(tabela: T, onde?: SQL): Promise<Linha<T> | null> {
    const linhas = await this.banco
      .select()
      .from(tabela as TabelaGlobal)
      .where(onde)
      .limit(1)
    return (linhas[0] as Linha<T> | undefined) ?? null
  }

  async contar(tabela: TabelaGlobal, onde?: SQL): Promise<number> {
    return this.banco.$count(tabela, onde)
  }

  inserir<T extends TabelaGlobal>(tabela: T, valores: T['$inferInsert'] | T['$inferInsert'][]) {
    return this.banco
      .insert(tabela as TabelaGlobal)
      .values(comoLista(valores) as never) as unknown as InsercaoEm<T>
  }

  /** Altera linhas. O filtro é obrigatório: alterar a tabela inteira nunca é o que se quer. */
  atualizar<T extends TabelaGlobal>(tabela: T, valores: Partial<T['$inferInsert']>, onde: SQL) {
    return this.banco
      .update(tabela as TabelaGlobal)
      .set(valores as never)
      .where(onde)
  }

  /** Remove linhas. O filtro é obrigatório. */
  apagar(tabela: TabelaGlobal, onde: SQL) {
    return this.banco.delete(tabela).where(onde)
  }

  /**
   * Insere uma linha só se `condicao` valer, no mesmo comando (`INSERT ... SELECT ... WHERE`):
   * atômico, sem janela entre conferir e gravar. Só valores simples (texto, número, `null`), sem
   * colunas JSON ou booleanas. `true` se a linha entrou.
   */
  async inserirSe<T extends TabelaGlobal>(
    tabela: T,
    valores: T['$inferInsert'],
    condicao: SQL,
  ): Promise<boolean> {
    const colunas = getTableColumns(tabela as TabelaGlobal) as Record<string, SQLiteColumn>
    const pares = Object.entries(valores as Record<string, unknown>).filter(
      ([, valor]) => valor !== undefined,
    )
    const nomes = pares.map(([campo]) => sql.identifier(colunas[campo].name))
    const dados = pares.map(([, valor]) => sql`${valor}`)
    const resultado = await this.banco.run(
      sql`insert into ${tabela} (${sql.join(nomes, sql`, `)}) select ${sql.join(dados, sql`, `)} where ${condicao}`,
    )
    return (resultado.meta?.changes ?? 0) > 0
  }

  /**
   * Como `inserirSe`, mas ainda não executada: entra no `lote` de quem age, e a condição é
   * conferida na hora em que o lote chega nela (as consultas do lote rodam em ordem, numa
   * transação). Os valores passam pela conversão da coluna (JSON e booleano), como num `inserir`.
   * Serve para a auditoria só gravar quando a mudança que ela descreve ainda vai acontecer.
   */
  inserirNoLoteSe<T extends TabelaGlobal>(tabela: T, valores: T['$inferInsert'], condicao: SQL) {
    // `insert ... select` com SQL leva todas as colunas, na ordem da tabela: a que não veio fica
    // com o padrão dela (ou nulo).
    const colunas = getTableColumns(tabela as TabelaGlobal) as Record<string, SQLiteColumn>
    const dados = Object.entries(colunas).map(([campo, coluna]) => {
      let valor = (valores as Record<string, unknown>)[campo]
      if (valor === undefined) valor = coluna.defaultFn ? coluna.defaultFn() : coluna.default
      if (valor === undefined || valor === null) return sql`${null}`
      return is(valor, SQL) ? valor : sql`${coluna.mapToDriverValue(valor)}`
    })
    return this.banco
      .insert(tabela as TabelaGlobal)
      .select(sql`select ${sql.join(dados, sql`, `)} where ${condicao}`)
  }

  lote(consultas: Lote) {
    return this.banco.batch(consultas)
  }
}

/**
 * Acesso a tabelas de cliente em todas as contas. Só para rotinas da plataforma (ver o topo do
 * arquivo). Não insere: quem cria dado de cliente sabe de qual conta é e usa `daConta`.
 */
export class EscopoEntreContas {
  constructor(
    private readonly banco: Banco,
    /** Por que esta consulta atravessa contas. Fica no código para quem revisa. */
    readonly motivo: string,
  ) {}

  selecionar<T extends TabelaDeConta>(tabela: T, onde?: SQL) {
    return this.banco
      .select()
      .from(tabela as TabelaDeConta)
      .where(onde)
      .$dynamic() as unknown as ConsultaDeLinhas<T>
  }

  selecionarCampos<C extends Campos>(campos: C, tabela: TabelaDeConta, onde?: SQL) {
    return this.banco.select(campos).from(tabela).where(onde)
  }

  async contar(tabela: TabelaDeConta, onde?: SQL): Promise<number> {
    return this.banco.$count(tabela, onde)
  }

  /** Altera linhas de várias contas. O filtro é obrigatório. */
  atualizar<T extends TabelaDeConta>(tabela: T, valores: AlteracaoDaConta<T>, onde: SQL) {
    const semDono: Record<string, unknown> = { ...valores }
    delete semDono.contaId
    return this.banco
      .update(tabela as TabelaDeConta)
      .set(semDono as never)
      .where(onde)
  }

  /** Remove linhas de várias contas (expurgo). O filtro é obrigatório. */
  apagar(tabela: TabelaDeConta, onde: SQL) {
    return this.banco.delete(tabela).where(onde)
  }

  lote(consultas: Lote) {
    return this.banco.batch(consultas)
  }
}

/**
 * Leitura do banco da Receita. Não há inserção, alteração nem remoção: os Workers nunca escrevem
 * nele (R1.2). As tabelas aceitas são só as de `shared/db/receita/esquema.ts`.
 */
export class EscopoDaReceita {
  constructor(private readonly banco: Banco) {}

  selecionar<T extends TabelaDaReceita>(tabela: T, onde?: SQL) {
    return this.banco
      .select()
      .from(tabela as TabelaDaReceita)
      .where(onde)
      .$dynamic() as unknown as ConsultaDaReceita<T>
  }

  /** Campos escolhidos; aceita `.groupBy()`, `.orderBy()`, `.limit()` e junção entre as tabelas. */
  selecionarCampos<C extends Campos>(campos: C, tabela: TabelaDaReceita, onde?: SQL) {
    return this.banco.select(campos).from(tabela).where(onde)
  }

  async primeiro<T extends TabelaDaReceita>(
    tabela: T,
    onde?: SQL,
  ): Promise<T['$inferSelect'] | null> {
    const linhas = await this.banco
      .select()
      .from(tabela as TabelaDaReceita)
      .where(onde)
      .limit(1)
    return (linhas[0] as T['$inferSelect'] | undefined) ?? null
  }

  async contar(tabela: TabelaDaReceita, onde?: SQL): Promise<number> {
    return this.banco.$count(tabela, onde)
  }
}

/** Consulta de linhas inteiras do banco da Receita, ainda não executada. */
export interface ConsultaDaReceita<T extends TabelaDaReceita> extends PromiseLike<
  T['$inferSelect'][]
> {
  orderBy(...colunas: (SQL | SQLiteColumn)[]): ConsultaDaReceita<T>
  limit(limite: number): ConsultaDaReceita<T>
  offset(pular: number): ConsultaDaReceita<T>
}

/**
 * Consulta de linhas inteiras de uma tabela, ainda não executada. Aceita `.orderBy()`, `.limit()`,
 * `.offset()` e `await`.
 */
export interface ConsultaDeLinhas<T extends TabelaDeConta | TabelaGlobal>
  extends PromiseLike<Linha<T>[]>, BatchItem<'sqlite'> {
  orderBy(...colunas: (SQL | SQLiteColumn)[]): ConsultaDeLinhas<T>
  limit(limite: number): ConsultaDeLinhas<T>
  offset(pular: number): ConsultaDeLinhas<T>
}

/** Inserção ainda não executada. */
export interface InsercaoEm<T extends TabelaDeConta | TabelaGlobal>
  extends PromiseLike<unknown>, BatchItem<'sqlite'> {
  /** Ignora a linha se ela bater em alguma restrição de unicidade. */
  onConflictDoNothing(): InsercaoEm<T>
  /** Se a linha já existe (pela coluna ou colunas de `target`), altera os campos de `set`. */
  onConflictDoUpdate(conflito: {
    target: SQLiteColumn | SQLiteColumn[]
    set: Partial<T['$inferInsert']>
    setWhere?: SQL
  }): InsercaoEm<T>
  /** Devolve as linhas que foram de fato inseridas (vazio se `onConflictDoNothing` ignorou). */
  returning(): PromiseLike<Linha<T>[]> & BatchItem<'sqlite'>
}

export function daConta(d1: D1Database, contaId: IdConta): EscopoDaConta {
  if (!contaId) throw new Error('Consulta a tabela de cliente sem conta.')
  return new EscopoDaConta(abrirBanco(d1), contaId)
}

export function global(d1: D1Database): EscopoGlobal {
  return new EscopoGlobal(abrirBanco(d1))
}

export function entreContas(d1: D1Database, motivo: string): EscopoEntreContas {
  if (!motivo.trim()) throw new Error('Informe por que a consulta atravessa contas.')
  return new EscopoEntreContas(abrirBanco(d1), motivo)
}

/** Porta de leitura do banco da Receita (`ambiente().RECEITA`). Ver `EscopoDaReceita`. */
export function daReceita(d1: D1Database): EscopoDaReceita {
  if (!d1) throw new Error('Banco da Receita (binding RECEITA) ausente.')
  return new EscopoDaReceita(abrirBanco(d1))
}
