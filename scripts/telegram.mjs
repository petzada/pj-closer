// Liga os avisos do PJ Closer no Telegram (assinatura nova, número de cliente que caiu).
// Uso: node scripts/telegram.mjs
// Pede o token do bot (criado no @BotFather), descobre a conversa que vai receber os avisos, grava
// TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID em .dev.vars (ignorado pelo git) e manda uma mensagem de
// teste. O token some da tela assim que é lido (ou cole-o antes em .dev.vars). Depois: node scripts/segredos-github.mjs e o deploy.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const ARQUIVO = '.dev.vars'
const API = 'https://api.telegram.org'

function perguntar(pergunta) {
  return new Promise((resolver) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    rl.question(pergunta, (resposta) => {
      rl.close()
      resolver(resposta.trim())
    })
  })
}

/** O token que já estiver em .dev.vars (colado no arquivo, num editor). */
function tokenGravado() {
  if (!existsSync(ARQUIVO)) return ''
  const linha = readFileSync(ARQUIVO, 'utf8')
    .split(/\r?\n/)
    .find((atual) => /^\s*TELEGRAM_BOT_TOKEN\s*=/.test(atual))
  return (linha?.split('=').slice(1).join('=') ?? '').trim().replace(/^"(.*)"$/, '$1')
}

async function chamar(token, metodo, corpo) {
  let resposta
  try {
    resposta = await fetch(`${API}/bot${token}/${metodo}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo ?? {}),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new Error('O Telegram não respondeu. Confira a internet e tente de novo.')
  }
  const lido = await resposta.json().catch(() => null)
  if (!lido?.ok)
    throw new Error(
      `O Telegram recusou (${resposta.status}): ${lido?.description ?? 'sem detalhe'}`,
    )
  return lido.result
}

function gravar(valores) {
  const linhas = existsSync(ARQUIVO) ? readFileSync(ARQUIVO, 'utf8').split(/\r?\n/) : []
  for (const [chave, valor] of Object.entries(valores)) {
    const linha = `${chave}="${valor}"`
    const onde = linhas.findIndex((atual) => new RegExp(`^\\s*${chave}\\s*=`).test(atual))
    if (onde >= 0) linhas[onde] = linha
    else linhas.push(linha)
  }
  writeFileSync(
    ARQUIVO,
    `${linhas
      .filter((linha, i) => linha !== '' || i < linhas.length - 1)
      .join('\n')
      .replace(/\n+$/, '')}\n`,
    'utf8',
  )
}

try {
  const gravado = tokenGravado()
  if (gravado) console.log(`Usando o token que já está em ${ARQUIVO}.`)
  const token = gravado || (await perguntar('Cole o token do bot (do @BotFather) e aperte Enter: '))
  // Tira o token da tela assim que ele é lido.
  if (!gravado && process.stdout.isTTY) console.clear()
  if (!/^\d+:[\w-]{30,}$/.test(token))
    throw new Error('Isso não parece um token de bot do Telegram.')

  const bot = await chamar(token, 'getMe')
  console.log(`Bot encontrado: @${bot.username}`)

  await perguntar(
    `Abra o Telegram, mande qualquer mensagem para @${bot.username} e aperte Enter aqui: `,
  )
  const novidades = await chamar(token, 'getUpdates', { allowed_updates: ['message'] })
  const conversa = novidades
    .map((item) => item.message?.chat)
    .filter((chat) => chat?.type === 'private')
    .at(-1)
  if (!conversa) {
    throw new Error(
      `Nenhuma mensagem chegou ao bot. Mande uma mensagem para @${bot.username} e rode de novo.`,
    )
  }

  gravar({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: String(conversa.id) })
  await chamar(token, 'sendMessage', {
    chat_id: conversa.id,
    text: '✅ PJ Closer: avisos ligados nesta conversa. Assinaturas novas e números de clientes que caírem chegam aqui.',
  })
  console.log(`\nPronto: os avisos vão para a conversa com ${conversa.first_name ?? 'você'}.`)
  console.log(
    `TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID gravados em ${ARQUIVO}. Confira a mensagem de teste no Telegram.`,
  )
} catch (erro) {
  console.error(`\nNão deu certo: ${erro instanceof Error ? erro.message : String(erro)}`)
  process.exitCode = 1
}
