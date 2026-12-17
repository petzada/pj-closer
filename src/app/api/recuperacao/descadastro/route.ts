// /api/recuperacao/descadastro: o link "não quero receber ofertas" dos e-mails de recuperação.
// Abre sem login: quem autentica é o token da oferta de recuperação (`t`), conferido dentro da
// conta (`c`).
// GET só mostra a confirmação (leitores de e-mail abrem links sozinhos e não podem descadastrar
// ninguém); POST grava o pedido. O desconto já dado continua valendo na página de assinatura.
import { idConta } from '@shared/contratos/conta'
import { repositorioDeRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { ambiente } from '@/lib/ambiente'

export const dynamic = 'force-dynamic'

function pagina(titulo: string, corpo: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${titulo} · PJ Closer</title>
<style>
  body { font-family: system-ui, sans-serif; background: #faf8f3; color: #1c1917; margin: 0; }
  main { max-width: 28rem; margin: 0 auto; padding: 4rem 1.25rem; }
  h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
  p { font-size: 1.0625rem; line-height: 1.5; margin: 0 0 1.25rem; }
  button { font: inherit; font-weight: 600; padding: 0.75rem 1.25rem; border: 0; border-radius: 0.5rem;
    background: #1c1917; color: #fff; cursor: pointer; }
  a { color: inherit; }
</style>
</head>
<body><main><h1>${titulo}</h1>${corpo}</main></body>
</html>`
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

const LINK_INVALIDO = () =>
  pagina(
    'Link inválido',
    '<p>Este link não vale mais. Se quiser parar de receber ofertas, responda o e-mail que você recebeu e a gente resolve.</p>',
    400,
  )

function ler(requisicao: Request): { conta: string; token: string } | null {
  const { searchParams } = new URL(requisicao.url)
  const conta = searchParams.get('c')?.trim() ?? ''
  const token = searchParams.get('t')?.trim() ?? ''
  if (!conta || conta.length > 100 || !/^[a-f0-9]{16,64}$/.test(token)) return null
  return { conta, token }
}

export async function GET(requisicao: Request) {
  if (!ler(requisicao)) return LINK_INVALIDO()
  return pagina(
    'Parar de receber ofertas?',
    '<p>Você deixa de receber e-mails de oferta do PJ Closer. Os avisos sobre a sua conta (cobrança, número desconectado) continuam.</p><form method="post"><button type="submit">Não quero receber ofertas</button></form>',
  )
}

export async function POST(requisicao: Request) {
  const lido = ler(requisicao)
  if (!lido) return LINK_INVALIDO()
  const d1 = ambiente().DB
  const contaId = idConta(lido.conta)
  const agora = Date.now()
  const feito = await repositorioDeRecuperacao(d1, contaId).recusarOfertas(lido.token, agora)
  if (!feito) return LINK_INVALIDO()
  return pagina(
    'Pronto',
    '<p>Você não vai mais receber e-mails de oferta do PJ Closer.</p><p><a href="/">Voltar ao PJ Closer</a></p>',
  )
}
