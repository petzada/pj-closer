// O drizzle-kit serve só para gerar o SQL de referência a partir do esquema (`npm run db:sql`).
// As migrations que rodam em produção são escritas à mão em `shared/db/migrations/` e aplicadas
// pelo CI com `wrangler d1 migrations apply`.
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './shared/db/esquema.ts',
})
