// /api/email/descadastro: o link "Não quero mais receber estes e-mails" dos lembretes (progresso da
// primeira semana e lembrete de onboarding). Abre sem login: quem autentica é o token assinado do
// link (`shared/email/descadastro.ts`), que leva a conta cifrada; o `contaId` nunca aparece no
// endereço.
//
// GET só mostra a confirmação (leitores de e-mail abrem links sozinhos e não podem descadastrar
// ninguém); POST grava o pedido. Grava na marca que todos os e-mails de oferta e lembrete já
// respeitam (`contas.ofertas_recusadas_em`). Repetir não muda nada. Os avisos da conta (cobrança,
// número, passagem) continuam.
import { idConta } from '@shared/contratos/conta'
import { repositorioDeContas } from '@shared/db/repos/contas/contas'
import { contaDoTokenDeDescadastro } from '@shared/email/descadastro'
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
    '<p>Este link não vale mais. Se quiser parar de receber estes e-mails, responda o e-mail que você recebeu e a gente resolve.</p>',
    400,
  )

function token(requisicao: Request): string {
  return new URL(requisicao.url).searchParams.get('t')?.trim() ?? ''
}

async function conta(requisicao: Request): Promise<string | null> {
  return contaDoTokenDeDescadastro(ambiente().EMAIL_WEBHOOK_SECRET, token(requisicao))
}

export async function GET(requisicao: Request) {
  if (!(await conta(requisicao))) return LINK_INVALIDO()
  return pagina(
    'Parar de receber estes e-mails?',
    '<p>Você deixa de receber os lembretes e as ofertas do PJ Closer por e-mail. Os avisos sobre a sua conta (cobrança, número desconectado, empresa esperando resposta) continuam.</p><form method="post"><button type="submit">Não quero mais receber estes e-mails</button></form>',
  )
}

export async function POST(requisicao: Request) {
  const contaId = await conta(requisicao)
  if (!contaId) return LINK_INVALIDO()
  const existe = await repositorioDeContas(
    ambiente().DB,
    idConta(contaId),
  ).recusarEmailsDeMarketing(Date.now())
  if (!existe) return LINK_INVALIDO()
  return pagina(
    'Pronto',
    '<p>Você não vai mais receber lembretes nem ofertas do PJ Closer por e-mail.</p><p><a href="/">Voltar ao PJ Closer</a></p>',
  )
}
