import 'server-only'
import { betterAuth } from 'better-auth'
import { ambiente } from './ambiente'

function criarAuth() {
  const env = ambiente()
  return betterAuth({
    // Em produção vale o domínio público; no `next dev`, o endereço local cadastrado no Google.
    baseURL: process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : env.SITE_URL,
    secret: env.AUTH_SECRET,
    // A biblioteca de login é a única que fala com o D1 fora da camada de dados (tabelas "user",
    // "session", "account" e "verification").
    database: env.DB,
    // Sem a conferência do esquema em tempo de execução: nos Workers ela varre o banco inteiro
    // (`sqlite_master` e um `pragma_table_info` por tabela) a cada pedido simultâneo de um isolate
    // novo, e uma rajada na página inicial estourou o limite do D1. As tabelas do
    // login vêm das migrations (`0001_esquema_inicial.sql`); ao atualizar o Better Auth, confira nas notas da
    // versão se o esquema dele mudou.
    advanced: { database: { validateSchema: false } },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      },
    },
  })
}

let auth: ReturnType<typeof criarAuth> | undefined

/** Login só com Google, gravando no D1. A instância nasce no primeiro pedido porque depende do ambiente do Worker. */
export function obterAuth() {
  auth ??= criarAuth()
  return auth
}
