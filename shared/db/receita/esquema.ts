// Esquema do banco da Receita (`pj-closer-receita`, binding `RECEITA` da interface), descrito com
// Drizzle. O SQL fica em `shared/db/receita/migrations/`, e `esquema.test.ts` (nesta pasta)
// garante que os dois batem. Dado público e global: não há dono por conta.
//
// Quem escreve aqui é só a carga mensal (RF2), pelo wrangler, fora dos Workers. Os Workers leem
// pela porta `daReceita` de `shared/db/dono.ts`, que não tem escrita.
//
// Convenções: CNPJ sempre texto (CNPJ alfanumérico desde jul/2026); telefones só dígitos com DDI
// 55, já normalizados (nono dígito); horários em ms desde 1970 (UTC); códigos de município e CNAE
// da Receita, como texto de dígitos.
import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { PORTES_DA_RECEITA, RESULTADOS_DA_CARGA } from '../../contratos/receita'

const booleano = (nome: string) => integer(nome, { mode: 'boolean' })

/** Uma empresa do recorte: ativa, matriz, natureza empresarial, aberta há até 12 meses. */
export const empresas = sqliteTable(
  'empresas',
  {
    cnpj: text('cnpj').primaryKey(),
    nomeFantasia: text('nome_fantasia'),
    razaoSocial: text('razao_social').notNull(),
    /** Só no MEI e no empresário individual (natureza 213-5), tirado da razão social sem números. */
    primeiroNomeTitular: text('primeiro_nome_titular'),
    /** CNAE principal, só dígitos (`4781400`). Os secundários não contam (R2.2). */
    cnae: text('cnae').notNull(),
    /** Código do município da Receita (`municipios.codigo`). */
    municipio: text('municipio').notNull(),
    bairro: text('bairro'),
    /** Data de início da atividade (meia-noite UTC do dia). */
    abertaEm: integer('aberta_em').notNull(),
    telefone1: text('telefone_1'),
    telefone2: text('telefone_2'),
    /** Algum dos dois telefones é celular. Ordena a busca (R2.10). */
    temCelular: booleano('tem_celular').notNull().default(false),
    porte: text('porte', { enum: PORTES_DA_RECEITA }).notNull(),
    /** Código da natureza jurídica (`2135` = empresário individual). */
    natureza: text('natureza').notNull(),
    mei: booleano('mei').notNull().default(false),
  },
  (t) => [
    index('empresas_busca_idx').on(
      t.municipio,
      t.cnae,
      sql`${t.temCelular} desc`,
      sql`${t.abertaEm} desc`,
    ),
    index('empresas_cnae_idx').on(t.cnae, t.abertaEm),
  ],
)

/** Municípios da Receita, para o autocompletar das duas buscas. */
export const municipios = sqliteTable(
  'municipios',
  {
    codigo: text('codigo').primaryKey(),
    /** Com acentos, para exibir (`Santo André`). */
    nome: text('nome').notNull(),
    uf: text('uf').notNull(),
    /** Minúsculo e sem acentos (`santo andre`), para a busca por prefixo. */
    nomeNormalizado: text('nome_normalizado').notNull(),
  },
  (t) => [index('municipios_nome_idx').on(t.nomeNormalizado)],
)

/** Atividades econômicas (CNAE), com a descrição da Receita. */
export const cnaes = sqliteTable('cnaes', {
  codigo: text('codigo').primaryKey(),
  descricao: text('descricao').notNull(),
})

/** Histórico das cargas mensais. O cartão do painel (RF8) lê daqui. */
export const cargas = sqliteTable(
  'cargas',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Mês da base da Receita (`AAAA-MM`). */
    mes: text('mes').notNull(),
    inicioEm: integer('inicio_em').notNull(),
    fimEm: integer('fim_em'),
    resultado: text('resultado', { enum: RESULTADOS_DA_CARGA }).notNull(),
    totalDeEmpresas: integer('total_de_empresas'),
    telefonesDeContadorRemovidos: integer('telefones_de_contador_removidos'),
    /** Motivo da falha ou da recusa, em português. Nunca segredo. */
    falha: text('falha'),
  },
  (t) => [index('cargas_inicio_idx').on(t.inicioEm)],
)

/** Todas as tabelas do banco da Receita. A porta `daReceita` só aceita estas. */
export const TABELAS_DA_RECEITA = { empresas, municipios, cnaes, cargas } as const
