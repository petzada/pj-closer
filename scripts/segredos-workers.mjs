// Monta, a partir das variáveis de ambiente, o JSON que o `wrangler secret bulk` lê pela entrada padrão.
// Uso (no CI): node scripts/segredos-workers.mjs NOME1 NOME2 --opcionais NOME3 | pnpm exec wrangler secret bulk
// Falha se algum segredo obrigatório estiver vazio, para não publicar um Worker sem credencial.
// Os nomes depois de `--opcionais` são de tasks futuras: vazios, ficam de fora com um aviso.
// Este script nunca mostra valores.
const argumentos = process.argv.slice(2)
const corte = argumentos.indexOf('--opcionais')
const obrigatorios = corte === -1 ? argumentos : argumentos.slice(0, corte)
const opcionais = corte === -1 ? [] : argumentos.slice(corte + 1)

// No GitHub Actions, as mensagens viram anotações (erro e aviso no resumo do run).
const noGitHub = process.env.GITHUB_ACTIONS === 'true'
const erro = noGitHub ? '::error::' : ''
const aviso = noGitHub ? '::warning::' : ''

const faltando = obrigatorios.filter((nome) => !process.env[nome])
if (obrigatorios.length === 0 || faltando.length > 0) {
  console.error(
    `${erro}Segredos ausentes: ${faltando.join(', ') || '(nenhum nome informado)'} (lista por ambiente em docs/deploy.md)`,
  )
  process.exit(1)
}

const semValor = opcionais.filter((nome) => !process.env[nome])
if (semValor.length > 0)
  console.error(`${aviso}Segredos opcionais ainda não cadastrados: ${semValor.join(', ')}`)

const nomes = [...obrigatorios, ...opcionais.filter((nome) => process.env[nome])]
process.stdout.write(
  JSON.stringify(Object.fromEntries(nomes.map((nome) => [nome, process.env[nome]]))),
)
