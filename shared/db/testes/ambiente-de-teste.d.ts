// Tipos dos módulos virtuais do ambiente de testes de Workers (`@cloudflare/vitest-plugin`).
// Declarados aqui, e não pelos tipos globais do pacote, porque o projeto usa os tipos da Cloudflare
// só por importação explícita (os globais brigam com os tipos de navegador do Next).

declare module 'cloudflare:workers' {
  export const env: import('../../contratos/ambiente').AmbienteDoMotor & {
    MIGRATIONS_DE_TESTE: import('cloudflare:test').D1Migration[]
    /** Banco da Receita em memória (só a interface tem o binding em produção). */
    RECEITA: import('@cloudflare/workers-types').D1Database
    MIGRATIONS_DA_RECEITA_DE_TESTE: import('cloudflare:test').D1Migration[]
  }
}

declare module 'cloudflare:test' {
  export interface D1Migration {
    name: string
    queries: string[]
  }
  export function applyD1Migrations(
    db: import('@cloudflare/workers-types').D1Database,
    migrations: D1Migration[],
    migrationsTableName?: string,
  ): Promise<void>
  /** Apaga os dados de todos os bindings (D1 inclusive). */
  export function reset(): Promise<void>

  export function createExecutionContext(): import('@cloudflare/workers-types').ExecutionContext
  export function waitOnExecutionContext(
    contexto: import('@cloudflare/workers-types').ExecutionContext,
  ): Promise<void>
  export function createScheduledController(opcoes?: {
    scheduledTime?: number | Date
    cron?: string
  }): import('@cloudflare/workers-types').ScheduledController
  export function createMessageBatch<Corpo = unknown>(
    fila: string,
    mensagens: { id: string; timestamp: Date; body: Corpo; attempts: number }[],
  ): import('@cloudflare/workers-types').MessageBatch<Corpo>
  export function getQueueResult(
    lote: import('@cloudflare/workers-types').MessageBatch<unknown>,
    contexto: import('@cloudflare/workers-types').ExecutionContext,
  ): Promise<{
    outcome: string
    ackAll: boolean
    retryBatch: { retry: boolean; delaySeconds?: number }
    explicitAcks: string[]
    retryMessages: { msgId: string; delaySeconds?: number }[]
  }>
}
