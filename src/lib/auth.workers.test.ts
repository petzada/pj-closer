// Ler a sessão não pode varrer o esquema do banco. O Better Auth 1.7 confere o esquema
// na primeira chamada de cada isolate (uma leitura do `sqlite_master` e um `pragma_table_info` por
// tabela) e, nos Workers, cada pedido simultâneo faz a sua. Numa rajada de visitas à página
// inicial, isso estourou o limite do D1 ("D1 DB is overloaded"). As tabelas do login vêm das
// migrations, então a conferência fica desligada.
import { describe, expect, it, vi } from 'vitest'

const consultas = vi.hoisted(() => [] as string[])

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ambiente', async () => {
  const { env } = await import('cloudflare:workers')
  // O D1 de teste, anotando cada SQL que o Better Auth prepara (só observa: quem consulta é ele).
  const banco = new Proxy(env.DB, {
    get(alvo, chave) {
      const valor: unknown = Reflect.get(alvo, chave, alvo)
      if (typeof valor !== 'function') return valor
      if (chave !== 'prepare') return valor.bind(alvo)
      return (sql: string) => {
        consultas.push(sql)
        return Reflect.apply(valor, alvo, [sql])
      }
    },
  })
  return {
    ambiente: () => ({
      ...env,
      DB: banco,
      SITE_URL: 'https://pj-closer.teste.invalid',
      AUTH_SECRET: 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres',
      GOOGLE_CLIENT_ID: 'cliente-de-teste',
      GOOGLE_CLIENT_SECRET: 'segredo-do-cliente-de-teste',
    }),
  }
})

import { obterAuth } from './auth'

describe('obterAuth', () => {
  it('lê a sessão de quem não está logado sem conferir o esquema no banco', async () => {
    const pedidos = Array.from({ length: 3 }, () =>
      obterAuth().api.getSession({ headers: new Headers() }),
    )
    expect(await Promise.all(pedidos)).toEqual([null, null, null])
    expect(consultas.filter((sql) => /sqlite_master|pragma_/i.test(sql))).toEqual([])
  })
})
