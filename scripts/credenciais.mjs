// Prepara e confere as credenciais locais do PJ Closer em .dev.vars (arquivo ignorado pelo git).
// Uso: node scripts/credenciais.mjs
// Cria o arquivo com todas as chaves vazias (sem apagar o que já foi preenchido) e mostra o que falta.
// Os valores você cola direto no arquivo, num editor de texto. Este script nunca mostra valores.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const ARQUIVO = '.dev.vars'

const ITENS = [
  ['WHATSMIAU_API_KEY', 'fase 0'],
  ['GOOGLE_CLIENT_ID', 'fase 0'],
  ['GOOGLE_CLIENT_SECRET', 'fase 0'],
  ['TESTE_NUMERO_PESSOAL', 'fase 0'],
  ['CLOUDFLARE_API_TOKEN', 'deploy (vai aos ambientes dev e producao do GitHub; docs/deploy.md)'],
  ['CLOUDFLARE_ACCOUNT_ID', 'deploy (vai aos ambientes dev e producao do GitHub)'],
  ['WOOVI_CHAVE_PRIVADA', 'dev: par que assina os avisos do simulador da Woovi (docs/deploy.md)'],
  ['GOOGLE_MAPS_API_KEY', 'fase 2'],
  ['ANTHROPIC_API_KEY', 'fase 3'],
  ['DEEPSEEK_API_KEY', 'fase 3'],
  ['SENTRY_DSN', 'fase 4'],
  ['ABACATEPAY_API_KEY', 'fase 5'],
  ['ABACATEPAY_WEBHOOK_SECRET', 'fase 5'],
  ['ABACATEPAY_PUBLIC_KEY', 'fase 5'],
  ['WOOVI_APP_ID', 'fase 5'],
  ['WOOVI_WEBHOOK_PUBLIC_KEY', 'fase 5'],
  ['MILLIONSEND_API_KEY', 'fase 5 (e-mail, T47)'],
  ['TELEGRAM_BOT_TOKEN', 'avisos ao fundador (node scripts/telegram.mjs preenche)'],
  ['TELEGRAM_CHAT_ID', 'avisos ao fundador (node scripts/telegram.mjs preenche)'],
  ['AGENTES_CHAT_TOKEN', 'suporte ao vivo: token do MCP do agentes.chat (docs/suporte-ao-vivo.md)'],
  ['AGENTES_CHAT_ACESSO_ID', 'suporte ao vivo: token de serviço do Access, produção'],
  ['AGENTES_CHAT_ACESSO_SEGREDO', 'suporte ao vivo: token de serviço do Access, produção'],
  ['AGENTES_CHAT_ACESSO_ID_DEV', 'suporte ao vivo: token de serviço do Access, dev'],
  ['AGENTES_CHAT_ACESSO_SEGREDO_DEV', 'suporte ao vivo: token de serviço do Access, dev'],
]

const valores = {}
if (existsSync(ARQUIVO)) {
  for (const linha of readFileSync(ARQUIVO, 'utf8').split(/\r?\n/)) {
    const achou = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (achou) valores[achou[1]] = achou[2].trim().replace(/^"(.*)"$/, '$1')
  }
}

for (const [chave] of ITENS) valores[chave] ??= ''
valores.WHATSMIAU_BASE_URL ||= 'https://api.whatsmiau.dev'
valores.SITE_URL ||= 'https://pjcloser.com'
valores.AUTH_SECRET ||= randomBytes(32).toString('hex')
valores.EMAIL_WEBHOOK_SECRET ||= randomBytes(32).toString('hex')
valores.WHATSMIAU_WEBHOOK_SECRET ||= randomBytes(24).toString('hex')
// Fase A (M0.4): chave da cifragem (32 bytes em base64, `shared/contratos/cifragem.ts`) e chave do
// HMAC do IP (`uso_por_ip`). Uma para produção e outra para o dev (`_DEV`): o dev não decifra o que
// a produção guardou. Trocar qualquer uma invalida o que já está cifrado ou contado.
for (const sufixo of ['', '_DEV']) {
  valores[`CHAVE_DE_CIFRAGEM${sufixo}`] ||= randomBytes(32).toString('base64')
  valores[`CHAVE_DO_IP${sufixo}`] ||= randomBytes(32).toString('hex')
}

const linhas = Object.entries(valores).map(([chave, valor]) => `${chave}="${valor}"`)
writeFileSync(ARQUIVO, `${linhas.join('\n')}\n`, 'utf8')

console.log(`\nSituação de ${ARQUIVO}:`)
for (const [chave, fase] of ITENS) {
  console.log(`  ${valores[chave] ? 'ok      ' : 'faltando'}  ${chave} (${fase})`)
}
console.log(
  '  ok        AUTH_SECRET, EMAIL_WEBHOOK_SECRET e WHATSMIAU_WEBHOOK_SECRET (gerados automaticamente)',
)
console.log(
  '  ok        CHAVE_DE_CIFRAGEM e CHAVE_DO_IP, de produção e do dev (_DEV) (gerados automaticamente)\n',
)
