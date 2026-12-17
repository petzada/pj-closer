// Testes ligados ao diff do branch (`pnpm test:related`, antes de abrir o PR).
// Compara com o ponto em que o branch saiu da `origin/main` (ou, na falta dela, do branch padrão do
// remoto) e roda `vitest related --run` só nos arquivos de código alterados.
// Sem arquivo de código no diff, não roda nada. Argumentos extras vão direto para o vitest.
// Mudança em esquema ou migration roda todos os testes de `shared/db`, porque `vitest related` só
// segue importações e as migrations são lidas do disco.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function base() {
  const atual = git('rev-parse', 'HEAD')
  for (const ref of ['origin/main', 'origin/HEAD']) {
    try {
      const comum = git('merge-base', 'HEAD', ref)
      if (comum !== atual) return comum
    } catch {
      // ref ausente: tenta a próxima
    }
  }
  return null
}

const desde = base()
if (!desde) {
  console.log('test-related: sem base no remoto para comparar; testes pulados.')
  process.exit(0)
}

const alterados = git('diff', '--name-only', '--diff-filter=d', desde, 'HEAD')
  .split('\n')
  .filter((arquivo) => arquivo && existsSync(arquivo))

const codigo = alterados.filter((arquivo) => /\.(c|m)?(t|j)sx?$/.test(arquivo))
const mexeuNoBanco = alterados.some((arquivo) => arquivo.startsWith('shared/db/migrations/'))

if (codigo.length === 0 && !mexeuNoBanco) {
  console.log('test-related: nenhum arquivo de código no diff; testes pulados.')
  process.exit(0)
}

const alvos = mexeuNoBanco ? [...codigo, 'shared/db/esquema.ts', 'shared/db/dono.ts'] : codigo
console.log(`test-related: ${alvos.length} arquivo(s) alterado(s) desde ${desde.slice(0, 8)}.`)
// O binário do vitest roda direto no Node, sem shell: a lista de arquivos não passa pelo limite de
// 8 KB da linha de comando do cmd no Windows.
const pacoteDoVitest = createRequire(import.meta.url).resolve('vitest/package.json')
const vitest = join(dirname(pacoteDoVitest), 'vitest.mjs')
const resultado = spawnSync(
  process.execPath,
  [vitest, 'related', '--run', '--passWithNoTests', ...process.argv.slice(2), ...alvos],
  { stdio: 'inherit' },
)
process.exit(resultado.status ?? 1)
