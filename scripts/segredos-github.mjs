// Copia do .dev.vars para os segredos do GitHub o que os workflows usam.
// Uso: node scripts/segredos-github.mjs [--limpar-repositorio]
//
// Os segredos ficam nos AMBIENTES do GitHub, e não no repositório (D7, 24/11/2026): um workflow de
// PR não enxerga segredo de ambiente, e os dois ambientes só aceitam a main.
// - `producao` (deploy.yml e reverter.yml): tudo o que sobe aos Workers, mais o token da Cloudflare
//   e o Telegram (aviso a cada produção);
// - `avisos` (alertas.yml): só o bot do Telegram;
// - `dev` (entrega.yml): os mesmos de produção, menos e-mail, Telegram e cartão (o dev não manda
//   nada para fora), mais a chave privada do simulador da Woovi (`WOOVI_CHAVE_PRIVADA`). O
//   agentes.chat usa o token de serviço do Access próprio do dev (`AGENTES_CHAT_ACESSO_ID_DEV` e
//   `AGENTES_CHAT_ACESSO_SEGREDO_DEV` no .dev.vars; no GitHub, sem o sufixo). As chaves da fase A
//   (`CHAVE_DE_CIFRAGEM`, `CHAVE_DO_IP`) também são próprias do dev (`_DEV` no .dev.vars).
// A lista completa por ambiente, com o que é obrigatório, fica em docs/deploy.md.
// `--limpar-repositorio`: depois de copiar sem falha, apaga as cópias antigas do nível do
// repositório (rode depois de um deploy verde com os ambientes já preenchidos).
//
// O repositório é o do remoto `origin` desta pasta (o `gh` descobre sozinho).
// Os valores vão pela entrada padrão do `gh`; este script nunca os mostra.
// Os opcionais podem estar vazios no .dev.vars: ficam de fora.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const OBRIGATORIOS = [
  'AUTH_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'WHATSMIAU_API_KEY',
  'EMAIL_WEBHOOK_SECRET',
  'WHATSMIAU_WEBHOOK_SECRET',
]
// Token da API da Cloudflare (Workers, D1 e Filas da conta) e id da conta: só o deploy usa. Ficam no
// .dev.vars com os demais; sem eles, o ambiente guarda o que já tinha.
const DA_CLOUDFLARE = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']
const DO_TELEGRAM = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']
const OPCIONAIS = [
  'GOOGLE_MAPS_API_KEY',
  'ANTHROPIC_API_KEY',
  'DEEPSEEK_API_KEY',
  'SENTRY_DSN',
  'ABACATEPAY_API_KEY',
  'ABACATEPAY_WEBHOOK_SECRET',
  'ABACATEPAY_PUBLIC_KEY',
  'WOOVI_APP_ID',
  'WOOVI_WEBHOOK_PUBLIC_KEY',
  'MILLIONSEND_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'AGENTES_CHAT_TOKEN',
  'AGENTES_CHAT_ACESSO_ID',
  'AGENTES_CHAT_ACESSO_SEGREDO',
  // Fase A (M0.4): cifragem (token da agenda e segredo do webhook) e HMAC do IP (teto antes do
  // pagamento). `node scripts/credenciais.mjs` gera as duas.
  'CHAVE_DE_CIFRAGEM',
  'CHAVE_DO_IP',
]
/** Com valor próprio no dev: no .dev.vars, com o sufixo `_DEV`; no GitHub, sem ele. */
const PROPRIOS_DO_DEV = [
  'AGENTES_CHAT_ACESSO_ID',
  'AGENTES_CHAT_ACESSO_SEGREDO',
  'CHAVE_DE_CIFRAGEM',
  'CHAVE_DO_IP',
]
/** Fora do dev: nada sai para fora de lá (sem e-mail, Telegram e cartão). */
const SO_DE_PRODUCAO = [
  'MILLIONSEND_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'ABACATEPAY_API_KEY',
  'ABACATEPAY_WEBHOOK_SECRET',
  'ABACATEPAY_PUBLIC_KEY',
]
/** Nome no GitHub e chave no .dev.vars, quando diferem. */
const DO_DEV = [
  ...[...OBRIGATORIOS, ...DA_CLOUDFLARE, 'WOOVI_CHAVE_PRIVADA']
    .concat(
      OPCIONAIS.filter((nome) => !SO_DE_PRODUCAO.includes(nome) && !PROPRIOS_DO_DEV.includes(nome)),
    )
    .map((nome) => [nome, nome]),
  ...PROPRIOS_DO_DEV.map((nome) => [nome, `${nome}_DEV`]),
]

const valores = {}
for (const linha of readFileSync('.dev.vars', 'utf8').split(/\r?\n/)) {
  const achou = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
  if (achou) valores[achou[1]] = achou[2].trim().replace(/^"(.*)"$/, '$1')
}

function gh(argumentos, entrada) {
  return spawnSync('gh', argumentos, {
    input: entrada,
    stdio: ['pipe', 'ignore', 'ignore'],
    shell: process.platform === 'win32',
  }).status
}

const mesmoNome = (nomes) => nomes.map((nome) => [nome, nome])
const AMBIENTES = {
  producao: mesmoNome([...OBRIGATORIOS, ...DA_CLOUDFLARE, ...OPCIONAIS]),
  avisos: mesmoNome(DO_TELEGRAM),
  dev: DO_DEV,
}

let falhas = 0
for (const [ambiente, pares] of Object.entries(AMBIENTES)) {
  for (const [nome, chave] of pares) {
    if (!valores[chave]) {
      if (OBRIGATORIOS.includes(nome)) {
        console.log(`faltando  ${ambiente}/${nome} (vazio no .dev.vars)`)
        falhas++
      } else {
        console.log(`pendente  ${ambiente}/${nome} (${chave} vazio no .dev.vars)`)
      }
      continue
    }
    const status = gh(['secret', 'set', nome, '--env', ambiente], valores[chave])
    console.log(`${status === 0 ? 'ok       ' : 'falhou   '} ${ambiente}/${nome}`)
    if (status !== 0) falhas++
  }
}

// Cópias antigas no nível do repositório: um workflow de PR conseguiria lê-las. Só apaga com tudo
// copiado, para o deploy não ficar sem credencial. `TESTE_NUMERO_PESSOAL` (fase 0) não é usado por
// nenhum workflow.
if (process.argv.includes('--limpar-repositorio')) {
  const semCloudflare = DA_CLOUDFLARE.filter((nome) => !valores[nome])
  if (falhas > 0 || semCloudflare.length > 0) {
    console.log(
      `Nada apagado do repositório: ${falhas > 0 ? 'corrija as falhas acima' : `ponha ${semCloudflare.join(' e ')} no .dev.vars`} e rode de novo.`,
    )
  } else {
    const nomes = Object.values(AMBIENTES)
      .flat()
      .map(([nome]) => nome)
    for (const nome of [...new Set([...nomes, 'TESTE_NUMERO_PESSOAL'])]) {
      const status = gh(['secret', 'delete', nome])
      console.log(`${status === 0 ? 'apagado  ' : 'ausente  '} repositório/${nome}`)
    }
  }
}
process.exit(falhas === 0 ? 0 : 1)
