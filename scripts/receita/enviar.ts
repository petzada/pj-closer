// Envia os recortes gerados por `processar.ts` ao bucket `pj-closer-receita-recortes` (R8.1), pela
// API S3 do R2, com as credenciais do token que só lê e escreve nesse bucket (ambiente
// `receita-vps`). Sem dependências: assinatura AWS v4 com `node:crypto`. O manifesto de cada alvo
// sobe por último, então quem acha o manifesto acha todos os pedaços.
//
//   R2_RECORTES_ACCESS_KEY_ID=... R2_RECORTES_SECRET_ACCESS_KEY=... R2_RECORTES_ENDPOINT=https://<conta>.r2.cloudflarestorage.com \
//   node --experimental-strip-types scripts/receita/enviar.ts --saida /tmp/receita/saida --prefixo 2026-11/123456
import { createHash, createHmac } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const BUCKET = 'pj-closer-receita-recortes'

function argumento(nome: string): string {
  const i = process.argv.indexOf(`--${nome}`)
  if (i < 0 || !process.argv[i + 1]) throw new Error(`Falta o argumento --${nome}.`)
  return process.argv[i + 1]
}

function variavel(nome: string): string {
  const valor = process.env[nome]
  if (!valor) throw new Error(`Falta ${nome} no ambiente receita-vps.`)
  return valor
}

const sha256 = (dado: string | Buffer) => createHash('sha256').update(dado).digest('hex')
const hmac = (chave: string | Buffer, dado: string) =>
  createHmac('sha256', chave).update(dado).digest()

/** PUT de um objeto, assinado com AWS v4 (região `auto` do R2). */
async function enviar(chave: string, corpo: Buffer, tipo: string) {
  const id = variavel('R2_RECORTES_ACCESS_KEY_ID')
  const segredo = variavel('R2_RECORTES_SECRET_ACCESS_KEY')
  const endpoint = new URL(variavel('R2_RECORTES_ENDPOINT'))
  const caminho = `/${BUCKET}/${chave.split('/').map(encodeURIComponent).join('/')}`
  const agora = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.[0-9]{3}/, '')
  const dia = agora.slice(0, 8)
  const hashDoCorpo = sha256(corpo)
  const cabecalhos: Record<string, string> = {
    'content-type': tipo,
    host: endpoint.host,
    'x-amz-content-sha256': hashDoCorpo,
    'x-amz-date': agora,
  }
  const nomes = Object.keys(cabecalhos).sort()
  const pedidoCanonico = [
    'PUT',
    caminho,
    '',
    ...nomes.map((n) => `${n}:${cabecalhos[n]}`),
    '',
    nomes.join(';'),
    hashDoCorpo,
  ].join('\n')
  const escopo = `${dia}/auto/s3/aws4_request`
  const texto = ['AWS4-HMAC-SHA256', agora, escopo, sha256(pedidoCanonico)].join('\n')
  const chaveDeAssinatura = hmac(
    hmac(hmac(hmac(`AWS4${segredo}`, dia), 'auto'), 's3'),
    'aws4_request',
  )
  const assinatura = createHmac('sha256', chaveDeAssinatura).update(texto).digest('hex')
  for (let tentativa = 1; ; tentativa++) {
    const resposta = await fetch(`${endpoint.origin}${caminho}`, {
      method: 'PUT',
      // O `host` entra na assinatura, mas quem manda o cabeçalho é o próprio fetch.
      headers: {
        'content-type': cabecalhos['content-type'],
        'x-amz-content-sha256': hashDoCorpo,
        'x-amz-date': agora,
        authorization: `AWS4-HMAC-SHA256 Credential=${id}/${escopo}, SignedHeaders=${nomes.join(';')}, Signature=${assinatura}`,
      },
      body: new Uint8Array(corpo),
    })
    if (resposta.ok) return
    const detalhe = (await resposta.text()).slice(0, 300)
    if (tentativa >= 3 || resposta.status < 500) {
      throw new Error(`O R2 respondeu ${resposta.status} ao enviar ${chave}: ${detalhe}`)
    }
    await new Promise((r) => setTimeout(r, 5_000 * tentativa))
  }
}

async function principal() {
  const saida = argumento('saida')
  const prefixo = argumento('prefixo')
  for (const alvo of readdirSync(saida)) {
    const pasta = join(saida, alvo)
    const arquivos = readdirSync(pasta).filter((a) => a.endsWith('.sql.gz'))
    for (const arquivo of arquivos) {
      await enviar(
        `${prefixo}/${alvo}/${arquivo}`,
        readFileSync(join(pasta, arquivo)),
        'application/gzip',
      )
    }
    await enviar(
      `${prefixo}/${alvo}/manifesto.json`,
      readFileSync(join(pasta, 'manifesto.json')),
      'application/json',
    )
    console.log(
      `${alvo}: ${arquivos.length} pedaços e o manifesto em ${BUCKET}/${prefixo}/${alvo}/.`,
    )
  }
}

principal().catch((erro) => {
  console.error(`Falha no envio ao bucket: ${(erro as Error).message}`)
  process.exit(1)
})
