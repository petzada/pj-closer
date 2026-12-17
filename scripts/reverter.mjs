// Reverte um Worker para o release anterior (workflow `reverter.yml`). Só código e segredos: o banco
// nunca é revertido (migrations são expand/contract, ver AGENTS.md).
// Uso (no CI): node scripts/reverter.mjs <nome-do-worker> [versao]
//
// Por que não o `wrangler rollback` sem versão: cada deploy cria DUAS versões na Cloudflare, uma do
// código (`version_upload`) e outra dos segredos (`secret`, criada pelo `wrangler secret bulk`).
// "Voltar uma" cairia na mesma versão do código, só sem os segredos novos. O release anterior é a
// última implantação ANTES da que publicou o código atual.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/**
 * @param {{ id?: string, annotations?: Record<string, string>, versions: { version_id: string, percentage: number }[] }[]} implantacoes
 *   `wrangler deployments list --json`, da mais antiga para a mais nova
 * @returns {string} id da versão para onde voltar
 */
export function versaoDoReleaseAnterior(implantacoes) {
  const deCodigo = (implantacao) => implantacao.annotations?.['workers/triggered_by'] !== 'secret'
  let atual = -1
  for (let i = implantacoes.length - 1; i >= 0; i--) {
    if (deCodigo(implantacoes[i])) {
      atual = i
      break
    }
  }
  if (atual <= 0) {
    throw new Error('Não há release anterior para voltar na lista de implantações deste Worker.')
  }
  const anterior = implantacoes[atual - 1]
  const versoes = anterior.versions ?? []
  if (versoes.length !== 1 || versoes[0].percentage !== 100) {
    throw new Error(
      'A implantação anterior não está com uma versão só a 100%: informe a versão à mão.',
    )
  }
  return versoes[0].version_id
}

function wrangler(argumentos) {
  return execFileSync('pnpm', ['exec', 'wrangler', ...argumentos], { encoding: 'utf8' })
}

function principal() {
  const [nome, versaoInformada] = process.argv.slice(2)
  if (!nome) {
    console.error('Uso: node scripts/reverter.mjs <nome-do-worker> [versao]')
    process.exit(1)
  }
  let versao = versaoInformada
  if (!versao) {
    const saida = wrangler(['deployments', 'list', '--name', nome, '--json'])
    versao = versaoDoReleaseAnterior(JSON.parse(saida.slice(saida.indexOf('['))))
  }
  console.log(`Revertendo ${nome} para a versão ${versao}.`)
  execFileSync(
    'pnpm',
    ['exec', 'wrangler', 'rollback', versao, '--name', nome, '--yes', '--message', 'reverter.yml'],
    { stdio: 'inherit' },
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) principal()
