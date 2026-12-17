import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import * as esquema from './esquema'
import { TABELAS_DE_CONTA, TABELAS_GLOBAIS } from './esquema'
import { bancoDeTeste, criarContaDeTeste } from './testes/isolamento'

const tabelasDeConta = Object.values(TABELAS_DE_CONTA)
const tabelasGlobais = Object.values(TABELAS_GLOBAIS)
const todas = [...tabelasDeConta, ...tabelasGlobais]

// Tabelas que existem no banco e ficam fora do esquema de propósito.
const FORA_DO_ESQUEMA = [
  'session', // login (Better Auth)
  'account',
  'verification',
  'd1_migrations',
]

// Colunas que ainda existem no banco mas saíram do esquema (expand/contract): o código já não as
// cita, e o drop vem numa migration de um deploy seguinte. Cada uma precisa ser anulável ou ter
// padrão, para o `insert` sem ela funcionar. Ao apagar a coluna, tire-a daqui.
const COLUNAS_EM_CONTRACAO: Record<string, string[]> = {}

describe('esquema e migrations', () => {
  it('toda tabela do esquema existe no banco com as mesmas colunas', async () => {
    const d1 = bancoDeTeste()
    for (const tabela of todas) {
      const nome = getTableName(tabela)
      const { results } = await d1
        .prepare(`select name from pragma_table_info('${nome}')`)
        .all<{ name: string }>()
      const emContracao = COLUNAS_EM_CONTRACAO[nome] ?? []
      const noBanco = results
        .map((coluna) => coluna.name)
        .filter((coluna) => !emContracao.includes(coluna))
        .sort()
      const noEsquema = Object.values(getTableColumns(tabela))
        .map((coluna) => coluna.name)
        .sort()
      if (nome === 'user') {
        // Do login só descrevemos parte das colunas.
        expect(noBanco, nome).toEqual(expect.arrayContaining(noEsquema))
      } else {
        expect(noBanco, nome).toEqual(noEsquema)
      }
    }
  })

  it('coluna em contração ainda existe e aceita insert sem ela (anulável ou com padrão)', async () => {
    const d1 = bancoDeTeste()
    for (const [tabela, colunas] of Object.entries(COLUNAS_EM_CONTRACAO)) {
      const { results } = await d1
        .prepare(
          `select name, "notnull" as obrigatoria, dflt_value as padrao from pragma_table_info('${tabela}')`,
        )
        .all<{ name: string; obrigatoria: number; padrao: string | null }>()
      for (const coluna of colunas) {
        const info = results.find((linha) => linha.name === coluna)
        expect(
          info,
          `${tabela}.${coluna} já saiu do banco: tire-a de COLUNAS_EM_CONTRACAO`,
        ).toBeDefined()
        expect(info!.obrigatoria === 0 || info!.padrao !== null, `${tabela}.${coluna}`).toBe(true)
      }
    }
  })

  it('toda tabela do banco está no esquema ou na lista de exceções', async () => {
    const { results } = await bancoDeTeste()
      .prepare(
        `select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_cf_%'`,
      )
      .all<{ name: string }>()
    const conhecidas = new Set([...todas.map((tabela) => getTableName(tabela)), ...FORA_DO_ESQUEMA])
    expect(results.map((linha) => linha.name).filter((nome) => !conhecidas.has(nome))).toEqual([])
  })

  it('toda tabela está classificada como de conta ou global', () => {
    const classificadas = new Set<unknown>(todas)
    const tabelas = Object.values(esquema).filter((valor) => is(valor, SQLiteTable))
    expect(tabelas.length).toBe(todas.length)
    for (const tabela of tabelas) expect(classificadas.has(tabela)).toBe(true)
  })

  it('tabela de conta tem dono; tabela global não tem', () => {
    for (const tabela of tabelasDeConta) {
      expect('contaId' in getTableColumns(tabela), getTableName(tabela)).toBe(true)
    }
    for (const tabela of tabelasGlobais) {
      const colunas = Object.values(getTableColumns(tabela)).map((coluna) => coluna.name)
      expect('contaId' in getTableColumns(tabela), getTableName(tabela)).toBe(false)
      expect(colunas, getTableName(tabela)).not.toContain('conta_id')
    }
  })

  it('apagar a conta apaga tudo o que é dela, menos o bloqueio global', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    await d1.batch([
      d1.prepare(
        `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") values ('cascata', 'C', 'cascata@teste.invalid', 1, '2026-01-01', '2026-01-01')`,
      ),
      d1
        .prepare(`insert into contas (id, criado_em, atualizado_em) values ('cascata', ?, ?)`)
        .bind(agora, agora),
      d1
        .prepare(
          `insert into leads (id, conta_id, lugar_id, nome, telefone, criado_em) values ('lead-c', 'cascata', 'lugar', 'Padaria', '5511999990001', ?)`,
        )
        .bind(agora),
      d1
        .prepare(
          `insert into reservas (telefone, reservada_por, reservada_em) values ('5511999990001', 'cascata', ?)`,
        )
        .bind(agora),
      d1
        .prepare(
          `insert into bloqueios (telefone, motivo, origem_conta, criado_em) values ('5511999990002', 'recusa', 'cascata', ?)`,
        )
        .bind(agora),
    ])

    await d1.prepare(`delete from "user" where id = 'cascata'`).run()

    const contar = async (sql: string) => (await d1.prepare(sql).first<{ n: number }>())?.n
    expect(await contar(`select count(*) n from contas where id = 'cascata'`)).toBe(0)
    expect(await contar(`select count(*) n from leads where conta_id = 'cascata'`)).toBe(0)
    expect(await contar(`select count(*) n from reservas where reservada_por = 'cascata'`)).toBe(0)
    expect(await contar(`select count(*) n from bloqueios where telefone = '5511999990002'`)).toBe(
      1,
    )
  })

  it('colunas da busca paginada (0004) têm padrão: linhas antigas continuam válidas', async () => {
    const d1 = bancoDeTeste()
    const padrao = async (tabela: string, coluna: string) =>
      (await d1
        .prepare(
          `select dflt_value v, "notnull" n from pragma_table_info('${tabela}') where name = ?`,
        )
        .bind(coluna)
        .first<{ v: string; n: number }>()) ?? null
    expect(await padrao('leads', 'classificacao_de_site')).toEqual({ v: "'sem_site'", n: 1 })
    expect(await padrao('buscas', 'chamadas_ao_maps')).toEqual({ v: '1', n: 1 })
    expect(await padrao('buscas', 'resultados_sem_site')).toEqual({ v: '0', n: 1 })
    expect(await padrao('buscas', 'resultados_so_rede_social')).toEqual({ v: '0', n: 1 })
  })

  it('base da TS7 (0007): tabela de auditoria e índices', async () => {
    const d1 = bancoDeTeste()
    const { results } = await d1
      .prepare(
        `select name from sqlite_master where type = 'index' and name in ('acoes_administrativas_criado_idx', 'eventos_de_saude_tipo_idx')`,
      )
      .all<{ name: string }>()
    expect(results.map((linha) => linha.name).sort()).toEqual([
      'acoes_administrativas_criado_idx',
      'eventos_de_saude_tipo_idx',
    ])
    // A auditoria não depende da conta existir (sem chave estrangeira em `conta_alvo`).
    await d1
      .prepare(
        `insert into acoes_administrativas (id, tipo, conta_alvo, autor, criado_em) values ('acao-1', 'pausar_envios', 'conta-que-nao-existe', 'fundador', 1)`,
      )
      .run()
  })

  it('e-mails (0008): um por fato em cada conta, e saem junto com a conta', async () => {
    const d1 = bancoDeTeste()
    const { results } = await d1
      .prepare(
        `select name from sqlite_master where type = 'index' and name in ('emails_conta_chave_uq', 'emails_estado_idx')`,
      )
      .all<{ name: string }>()
    expect(results.map((linha) => linha.name).sort()).toEqual([
      'emails_conta_chave_uq',
      'emails_estado_idx',
    ])
    await d1.batch([
      d1.prepare(
        `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") values ('email-cascata', 'E', 'email-cascata@teste.invalid', 1, '2026-01-01', '2026-01-01')`,
      ),
      d1.prepare(
        `insert into contas (id, criado_em, atualizado_em) values ('email-cascata', 1, 1)`,
      ),
      d1.prepare(
        `insert into emails (id, conta_id, tipo, chave, enviar_a_partir_de, criado_em, atualizado_em) values ('e1', 'email-cascata', 'numero_banido', 'banimento:c', 1, 1, 1)`,
      ),
    ])
    await expect(
      d1
        .prepare(
          `insert into emails (id, conta_id, tipo, chave, enviar_a_partir_de, criado_em, atualizado_em) values ('e2', 'email-cascata', 'numero_banido', 'banimento:c', 1, 1, 1)`,
        )
        .run(),
    ).rejects.toThrow()
    await d1.prepare(`delete from "user" where id = 'email-cascata'`).run()
    const sobra = await d1
      .prepare(`select count(*) n from emails where conta_id = 'email-cascata'`)
      .first<{ n: number }>()
    expect(sobra?.n).toBe(0)
  })

  it('reserva e bloqueio são únicos por telefone', async () => {
    const d1 = bancoDeTeste()
    const agora = Date.now()
    await d1
      .prepare(
        `insert into bloqueios (telefone, motivo, criado_em) values ('5511988880000', 'recusa', ?)`,
      )
      .bind(agora)
      .run()
    await expect(
      d1
        .prepare(
          `insert into bloqueios (telefone, motivo, criado_em) values ('5511988880000', 'pedido', ?)`,
        )
        .bind(agora)
        .run(),
    ).rejects.toThrow()
  })

  it('vendedores, contract 2/2 (0052): sem gatilhos nem estruturas antigas, e vendedor obrigatório', async () => {
    const d1 = bancoDeTeste()
    const nomes = async (sql: string) =>
      (await d1.prepare(sql).all<{ name: string }>()).results.map((linha) => linha.name)
    // Com `perfis_de_oferta` saem também as colunas e o índice da trava da oferta (#210).
    expect(
      await nomes(
        `select name from sqlite_master where type = 'trigger' or name in ('perfis_de_oferta', 'estados_de_envio') or name like 'perfis_de_oferta_%'`,
      ),
    ).toEqual([])
    for (const tabela of [
      'conexoes',
      'campanhas',
      'fila_de_envio',
      'conversas',
      'eventos_de_saude',
    ]) {
      const coluna = await d1
        .prepare(
          `select "notnull" n from pragma_table_info('${tabela}') where name = 'vendedor_id'`,
        )
        .first<{ n: number }>()
      expect(coluna, tabela).toEqual({ n: 1 })
    }
    // O índice parcial voltou com a reconstrução de `conexoes`.
    expect(
      await nomes(
        `select name from sqlite_master where name = 'conexoes_viva_por_vendedor_uq' and sql like '%where%removida_em%is null%'`,
      ),
    ).toEqual(['conexoes_viva_por_vendedor_uq'])
  })

  it('fase A (0002): o mesmo CNPJ não abre duas contas; conta sem CNPJ continua valendo', async () => {
    const d1 = bancoDeTeste()
    const [a, b, c] = [
      await criarContaDeTeste(d1),
      await criarContaDeTeste(d1),
      await criarContaDeTeste(d1),
    ]
    await d1.prepare(`update contas set cnpj = '12345678000100' where id = ?`).bind(a).run()
    await expect(
      d1.prepare(`update contas set cnpj = '12345678000100' where id = ?`).bind(b).run(),
    ).rejects.toThrow()
    // Duas contas sem CNPJ (as de antes da coluna) não colidem.
    const semCnpj = await d1
      .prepare(`select count(*) n from contas where id in (?, ?) and cnpj is null`)
      .bind(b, c)
      .first<{ n: number }>()
    expect(semCnpj?.n).toBe(2)
  })

  it('lista de espera (0012, contract): a tabela e o índice saíram do banco', async () => {
    const { results } = await bancoDeTeste()
      .prepare(`select name from sqlite_master where name like 'lista_de_espera%'`)
      .all<{ name: string }>()
    expect(results).toEqual([])
  })
})
