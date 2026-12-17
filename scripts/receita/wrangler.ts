// O wrangler nos jobs do runner do GitHub (`verificar` e `carregar`): consultas e importação no D1
// da Receita e leitura do bucket dos recortes. Usa o CLOUDFLARE_API_TOKEN do ambiente do job.
import { spawnSync } from 'node:child_process'

export type Alvo = 'producao' | 'dev'
export const ALVOS: readonly Alvo[] = ['producao', 'dev']

/** O D1 da Receita de cada alvo, como está no `wrangler.jsonc` da interface. */
const BANCO: Record<Alvo, { nome: string; ambiente: string[] }> = {
  producao: { nome: 'pj-closer-receita', ambiente: [] },
  dev: { nome: 'pj-closer-receita-dev', ambiente: ['--env', 'dev'] },
}

export const BUCKET_DOS_RECORTES = 'pj-closer-receita-recortes'

function wrangler(argumentos: string[]): string {
  const r = spawnSync('pnpm', ['exec', 'wrangler', ...argumentos], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    shell: process.platform === 'win32',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  })
  if (r.status !== 0) {
    const saida = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n')
    throw new Error(`wrangler ${argumentos.slice(0, 3).join(' ')} falhou:\n${saida}`)
  }
  return r.stdout
}

/** Uma consulta no D1 remoto do alvo. Devolve as linhas da última instrução. */
export function consultar<T = Record<string, unknown>>(alvo: Alvo, sql: string): T[] {
  const { nome, ambiente } = BANCO[alvo]
  const saida = wrangler([
    'd1',
    'execute',
    nome,
    ...ambiente,
    '--remote',
    '--json',
    '--command',
    sql,
  ])
  const inicio = saida.indexOf('[')
  const resultado = JSON.parse(saida.slice(inicio)) as { results: T[]; success: boolean }[]
  const ultimo = resultado[resultado.length - 1]
  if (!ultimo?.success) throw new Error(`O D1 recusou a consulta: ${sql.slice(0, 200)}`)
  return ultimo.results
}

/** Importa um arquivo SQL no D1 remoto do alvo. O D1 aplica o arquivo inteiro ou nada. */
export function importar(alvo: Alvo, arquivo: string): void {
  const { nome, ambiente } = BANCO[alvo]
  wrangler(['d1', 'execute', nome, ...ambiente, '--remote', '--yes', '--file', arquivo])
}

/** Baixa um objeto do bucket dos recortes. */
export function baixarDoBucket(chave: string, destino: string): void {
  wrangler([
    'r2',
    'object',
    'get',
    `${BUCKET_DOS_RECORTES}/${chave}`,
    '--remote',
    '--file',
    destino,
  ])
}
