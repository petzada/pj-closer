// Utilitário do teste de isolamento entre contas e entre responsáveis da mesma conta (RF2). Toda
// task que cria um repositório acrescenta um teste com ele (ver o exemplo em
// `shared/db/repos/contas/contas.test.ts`).
//
// Como funciona: cria duas contas, A e B. `semear` grava dados na conta A e devolve o que os testes
// precisam saber deles (identificadores). Cada item de `tentativas` roda COMO A CONTA B, tentando
// ler ou mexer nos dados de A. O teste passa se:
//   1. a tentativa não devolveu nada (null, undefined, false, 0, lista vazia ou objeto vazio), ou
//      lançou erro; e
//   2. nenhuma linha da conta A mudou em nenhuma tabela de cliente.
//
// Roda no ambiente de testes de Workers, com o D1 em memória (sem banco local, sem Docker).
import type { D1Database } from '@cloudflare/workers-types'
import { env } from 'cloudflare:workers'
import { eq, getTableName } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { idConta, type IdConta } from '../../contratos/conta'
import { idUsuarioDaConta, type IdUsuarioDaConta } from '../../contratos/usuarios-da-conta'
import { entreContas, global } from '../dono'
import { TABELAS_DE_CONTA, contas, usuarios } from '../esquema'

/** D1 em memória do ambiente de testes, já com todas as migrations aplicadas. */
export function bancoDeTeste(): D1Database {
  return env.DB
}

let sequencia = 0

/**
 * Os dois `insert` de uma conta nova (usuário do login e conta). Colunas que o esquema do Drizzle
 * não descreve ("emailVerified", "updatedAt") são da biblioteca de login; por isso este é o único
 * ponto que escreve em "user" com SQL direto.
 */
function insercoesDeContaNova(d1: D1Database, apelido: string) {
  sequencia += 1
  const id = `${apelido}-${sequencia}-${crypto.randomUUID().slice(0, 8)}`
  const agora = Date.now()
  const contaId = idConta(id)
  const insercoes = [
    d1
      .prepare(
        `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
       values (?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        id,
        `Conta ${id}`,
        `${id}@teste.invalid`,
        new Date(agora + sequencia).toISOString(),
        new Date(agora).toISOString(),
      ),
    d1
      .prepare(
        `insert into contas (id, papel, criado_em, atualizado_em) values (?, 'cliente', ?, ?)`,
      )
      .bind(contaId, agora + sequencia, agora + sequencia),
    // O vendedor principal nasce com a conta, como em `garantirConta`.
    d1
      .prepare(
        `insert or ignore into vendedores (id, conta_id, papel, nome, estado, criado_em, atualizado_em)
       values (?, ?, 'principal', 'Meu vendedor', 'ativo', ?, ?)`,
      )
      .bind(contaId, contaId, agora + sequencia, agora + sequencia),
    // O gestor que criou a conta, com o mesmo id dela (`gestorPrincipalDa`, migration 0002).
    d1
      .prepare(
        `insert or ignore into usuarios_da_conta
         (id, conta_id, usuario_id, papel, nome, email, estado, aceito_em, criado_em, atualizado_em)
       values (?, ?, ?, 'gestor', ?, ?, 'ativo', ?, ?, ?)`,
      )
      .bind(
        contaId,
        contaId,
        contaId,
        `Conta ${id}`,
        `${id}@teste.invalid`,
        agora + sequencia,
        agora + sequencia,
        agora + sequencia,
      ),
  ]
  return { contaId, insercoes }
}

/** Cria um usuário do login e a conta dele. Cada chamada cria uma conta nova. */
export async function criarContaDeTeste(
  d1: D1Database = bancoDeTeste(),
  apelido = 'conta',
): Promise<IdConta> {
  const { contaId, insercoes } = insercoesDeContaNova(d1, apelido)
  await d1.batch(insercoes)
  return contaId
}

/**
 * Cria `quantas` contas numa ida só ao D1, na ordem da lista (a primeira é a mais antiga). Para
 * testes de volume: uma ida por conta, com centenas de contas, levava segundos.
 */
export async function criarContasDeTeste(
  d1: D1Database,
  apelido: string,
  quantas: number,
): Promise<IdConta[]> {
  const novas = Array.from({ length: quantas }, () => insercoesDeContaNova(d1, apelido))
  await d1.batch(novas.flatMap((nova) => nova.insercoes))
  return novas.map((nova) => nova.contaId)
}

/** Todas as linhas de uma conta em todas as tabelas de cliente, para comparar antes e depois. */
export async function retratoDaConta(
  d1: D1Database,
  contaId: IdConta,
): Promise<Record<string, unknown[]>> {
  const escopo = entreContas(d1, 'teste de isolamento: retrato de todas as tabelas da conta')
  const retrato: Record<string, unknown[]> = {}
  for (const tabela of Object.values(TABELAS_DE_CONTA)) {
    const linhas = await escopo.selecionar(tabela, eq(tabela.contaId, contaId))
    retrato[getTableName(tabela)] = [...linhas].sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)),
    )
  }
  return retrato
}

function vazio(valor: unknown): boolean {
  if (valor === null || valor === undefined || valor === false || valor === 0) return true
  if (Array.isArray(valor)) return valor.length === 0
  if (typeof valor === 'object') return Object.keys(valor as object).length === 0
  return false
}

export interface CenarioDeIsolamento<Dados> {
  /** Grava dados na conta A e devolve o que as tentativas precisam (identificadores, por exemplo). */
  semear(d1: D1Database, contaA: IdConta): Promise<Dados>
  /**
   * Cada função roda como a conta B e tenta alcançar os dados de A. Deve devolver o que o
   * repositório devolveu (o utilitário confere que veio vazio) ou lançar erro.
   */
  tentativas: Record<string, (d1: D1Database, contaB: IdConta, dadosDeA: Dados) => Promise<unknown>>
}

/** Registra os testes de isolamento de um domínio. Chame no nível do arquivo de teste. */
export function testarIsolamento<Dados>(
  dominio: string,
  cenario: CenarioDeIsolamento<Dados>,
): void {
  describe(`isolamento entre contas: ${dominio}`, () => {
    for (const [nome, tentar] of Object.entries(cenario.tentativas)) {
      it(`a conta B não consegue ${nome}`, async () => {
        const d1 = bancoDeTeste()
        const contaA = await criarContaDeTeste(d1, 'a')
        const contaB = await criarContaDeTeste(d1, 'b')
        const dadosDeA = await cenario.semear(d1, contaA)
        const antes = await retratoDaConta(d1, contaA)

        let resultado: unknown
        try {
          resultado = await tentar(d1, contaB, dadosDeA)
        } catch {
          resultado = null
        }

        expect(vazio(resultado), `a tentativa devolveu dados: ${JSON.stringify(resultado)}`).toBe(
          true,
        )
        expect(await retratoDaConta(d1, contaA)).toEqual(antes)
      })
    }

    it('a semeadura gravou algo na conta A (senão o teste não prova nada)', async () => {
      const d1 = bancoDeTeste()
      const contaA = await criarContaDeTeste(d1, 'a')
      const antes = JSON.stringify(await retratoDaConta(d1, contaA))
      await cenario.semear(d1, contaA)
      expect(JSON.stringify(await retratoDaConta(d1, contaA))).not.toBe(antes)
    })
  })
}

/**
 * Cria um responsável ativo na conta (usuário do login e linha em `usuarios_da_conta`). Cada chamada
 * cria um novo. Devolve o id da linha (`responsavelId`).
 */
export async function criarResponsavelDeTeste(
  d1: D1Database,
  contaId: IdConta,
  apelido = 'responsavel',
): Promise<IdUsuarioDaConta> {
  return (await criarResponsavelComLoginDeTeste(d1, contaId, apelido)).id
}

/**
 * Como `criarResponsavelDeTeste`, devolvendo também o login (`user.id`). O id da linha é diferente
 * do id do login, como no convite de verdade: quem troca um pelo outro é pego no teste.
 */
export async function criarResponsavelComLoginDeTeste(
  d1: D1Database,
  contaId: IdConta,
  apelido = 'responsavel',
): Promise<{ id: IdUsuarioDaConta; login: string }> {
  sequencia += 1
  const login = `${apelido}-${sequencia}-${crypto.randomUUID().slice(0, 8)}`
  const id = `linha-${login}`
  const agora = Date.now()
  await d1.batch([
    d1
      .prepare(
        `insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
       values (?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        login,
        `Responsável ${login}`,
        `${login}@teste.invalid`,
        new Date(agora).toISOString(),
        new Date(agora).toISOString(),
      ),
    d1
      .prepare(
        `insert into usuarios_da_conta
         (id, conta_id, usuario_id, papel, nome, email, estado, aceito_em, criado_em, atualizado_em)
       values (?, ?, ?, 'responsavel', ?, ?, 'ativo', ?, ?, ?)`,
      )
      .bind(
        id,
        contaId,
        login,
        `Responsável ${login}`,
        `${login}@teste.invalid`,
        agora,
        agora,
        agora,
      ),
  ])
  return { id: idUsuarioDaConta(id), login }
}

export interface CenarioDeIsolamentoEntreResponsaveis<Dados> {
  /** Grava dados do responsável A (na conta comum) e devolve o que as tentativas precisam. */
  semear(d1: D1Database, contaId: IdConta, responsavelA: IdUsuarioDaConta): Promise<Dados>
  /**
   * Cada função roda como o responsável B, da MESMA conta, e tenta alcançar os dados de A. Deve
   * devolver o que o repositório devolveu (o utilitário confere que veio vazio) ou lançar erro.
   */
  tentativas: Record<
    string,
    (
      d1: D1Database,
      contaId: IdConta,
      responsavelB: IdUsuarioDaConta,
      dadosDeA: Dados,
    ) => Promise<unknown>
  >
}

/**
 * Registra os testes de isolamento entre responsáveis da mesma conta (RF2): o responsável vê e
 * conduz só o que é dele. Mesmo critério de `testarIsolamento`: a tentativa volta vazia (ou lança) e
 * nenhuma linha da conta muda.
 */
export function testarIsolamentoEntreResponsaveis<Dados>(
  dominio: string,
  cenario: CenarioDeIsolamentoEntreResponsaveis<Dados>,
): void {
  describe(`isolamento entre responsáveis: ${dominio}`, () => {
    for (const [nome, tentar] of Object.entries(cenario.tentativas)) {
      it(`o responsável B não consegue ${nome}`, async () => {
        const d1 = bancoDeTeste()
        const contaId = await criarContaDeTeste(d1, 'r')
        const responsavelA = await criarResponsavelDeTeste(d1, contaId, 'ra')
        const responsavelB = await criarResponsavelDeTeste(d1, contaId, 'rb')
        const dadosDeA = await cenario.semear(d1, contaId, responsavelA)
        const antes = await retratoDaConta(d1, contaId)

        let resultado: unknown
        try {
          resultado = await tentar(d1, contaId, responsavelB, dadosDeA)
        } catch {
          resultado = null
        }

        expect(vazio(resultado), `a tentativa devolveu dados: ${JSON.stringify(resultado)}`).toBe(
          true,
        )
        expect(await retratoDaConta(d1, contaId)).toEqual(antes)
      })
    }

    it('a semeadura gravou algo do responsável A (senão o teste não prova nada)', async () => {
      const d1 = bancoDeTeste()
      const contaId = await criarContaDeTeste(d1, 'r')
      const responsavelA = await criarResponsavelDeTeste(d1, contaId, 'ra')
      const antes = JSON.stringify(await retratoDaConta(d1, contaId))
      await cenario.semear(d1, contaId, responsavelA)
      expect(JSON.stringify(await retratoDaConta(d1, contaId))).not.toBe(antes)
    })
  })
}

/** Apaga as contas de teste (e, em cascata, tudo o que é delas). Uso opcional entre testes. */
export async function apagarContasDeTeste(d1: D1Database = bancoDeTeste()): Promise<void> {
  const todas = await entreContas(d1, 'teste: limpar contas').selecionar(contas)
  for (const conta of todas) await global(d1).apagar(usuarios, eq(usuarios.id, conta.contaId))
}
