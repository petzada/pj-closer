// A rede de segurança da preparação dos testes: se o `reset()` do plugin deixar o banco do arquivo
// anterior, `esvaziar` apaga tudo e as migrations voltam a valer do zero.
import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'

import { contas } from '../esquema'
import { entreContas } from '../dono'
import { esvaziar } from './esvaziar'
import { bancoDeTeste, criarContaDeTeste } from './isolamento'

const todasAsContas = (d1: ReturnType<typeof bancoDeTeste>) =>
  entreContas(d1, 'teste da limpeza do banco entre arquivos').selecionar(contas)

it('apaga o que sobrou de outro arquivo, com chaves estrangeiras, e as migrations recriam o banco', async () => {
  const d1 = bancoDeTeste()
  // Como se um arquivo anterior tivesse deixado contas (com linhas que apontam para elas).
  await criarContaDeTeste(d1, 'sobra')
  await criarContaDeTeste(d1, 'sobra')
  expect((await todasAsContas(d1)).length).toBeGreaterThanOrEqual(2)

  const apagadas = await esvaziar(d1)
  expect(apagadas).toContain('contas')
  expect(apagadas).toContain('d1_migrations')

  // Banco limpo: nada para apagar na segunda vez.
  expect(await esvaziar(d1)).toEqual([])

  await applyD1Migrations(d1, env.MIGRATIONS_DE_TESTE)
  expect(await todasAsContas(d1)).toEqual([])
  // E o banco recriado funciona.
  await criarContaDeTeste(d1, 'depois')
  expect(await todasAsContas(d1)).toHaveLength(1)
})
