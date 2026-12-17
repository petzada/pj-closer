import { env } from 'cloudflare:workers'
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { daReceita, EscopoDaReceita } from '../dono'
import { cargas, cnaes, empresas, municipios, TABELAS_DA_RECEITA } from './esquema'

const d1 = () => env.RECEITA

describe('banco da Receita: esquema e migrations', () => {
  it('toda tabela do esquema existe com as mesmas colunas, e não há tabela a mais', async () => {
    for (const tabela of Object.values(TABELAS_DA_RECEITA)) {
      const nome = getTableName(tabela)
      const { results } = await d1()
        .prepare(`select name from pragma_table_info('${nome}')`)
        .all<{ name: string }>()
      const noEsquema = Object.values(getTableColumns(tabela)).map((coluna) => coluna.name)
      expect(results.map((coluna) => coluna.name).sort(), nome).toEqual(noEsquema.sort())
    }
    const { results } = await d1()
      .prepare(
        `select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_cf_%' and name <> 'd1_migrations'`,
      )
      .all<{ name: string }>()
    const conhecidas = Object.values(TABELAS_DA_RECEITA).map((tabela) => getTableName(tabela))
    expect(results.map((linha) => linha.name).sort()).toEqual(conhecidas.sort())
  })

  it('a busca usa o índice por município, CNAE, celular e abertura', async () => {
    const { results } = await d1()
      .prepare(
        `explain query plan select cnpj from empresas where municipio = ? and cnae in (?, ?) order by tem_celular desc, aberta_em desc limit 60`,
      )
      .bind('7107', '4781400', '4782201')
      .all<{ detail: string }>()
    expect(results.map((linha) => linha.detail).join(' ')).toContain('empresas_busca_idx')
  })
})

describe('porta daReceita', () => {
  it('lê, conta e junta as tabelas da Receita', async () => {
    const banco = d1()
    await banco.batch([
      banco.prepare(
        `insert into municipios (codigo, nome, uf, nome_normalizado) values ('7107', 'São Paulo', 'SP', 'sao paulo')`,
      ),
      banco.prepare(`insert into cnaes (codigo, descricao) values ('4781400', 'Vestuário')`),
      banco.prepare(
        `insert into empresas (cnpj, razao_social, cnae, municipio, aberta_em, telefone_1, tem_celular, porte, natureza, mei)
         values ('12345678000199', 'MARIA DA SILVA 12345678900', '4781400', '7107', 1000, '5511999990001', 1, 'mei', '2135', 1)`,
      ),
      banco.prepare(
        `insert into cargas (mes, inicio_em, fim_em, resultado, total_de_empresas, telefones_de_contador_removidos) values ('2026-11', 1, 2, 'ok', 1, 0)`,
      ),
    ])
    const receita = daReceita(banco)
    expect(await receita.contar(empresas, eq(empresas.cnae, '4781400'))).toBe(1)
    const empresa = await receita.primeiro(empresas, eq(empresas.cnpj, '12345678000199'))
    expect(empresa).toMatchObject({ temCelular: true, mei: true, porte: 'mei' })
    const porCidade = await receita
      .selecionarCampos(
        { nome: municipios.nome, uf: municipios.uf, total: sql<number>`count(*)` },
        empresas,
        eq(empresas.cnae, '4781400'),
      )
      .innerJoin(municipios, eq(municipios.codigo, empresas.municipio))
      .groupBy(municipios.codigo)
    expect(porCidade).toEqual([{ nome: 'São Paulo', uf: 'SP', total: 1 }])
    expect(await receita.selecionar(cnaes)).toEqual([{ codigo: '4781400', descricao: 'Vestuário' }])
    expect((await receita.selecionar(cargas))[0]).toMatchObject({ mes: '2026-11', resultado: 'ok' })
  })

  it('não tem nenhum método de escrita', () => {
    const metodos = Object.getOwnPropertyNames(EscopoDaReceita.prototype)
    expect(metodos.sort()).toEqual(
      ['constructor', 'contar', 'primeiro', 'selecionar', 'selecionarCampos'].sort(),
    )
  })

  it('recusa abrir sem o binding', () => {
    expect(() => daReceita(undefined as never)).toThrow('RECEITA')
  })
})
