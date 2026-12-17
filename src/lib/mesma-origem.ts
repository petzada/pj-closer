// Proteção contra CSRF nas rotas de API da área logada (`comConta`, `comFundador` e as demais
// guardas de `src/lib/sessao.ts`). O cookie de sessão é SameSite=Lax, que vale para todo o site
// `pjcloser.com`: uma página em qualquer subdomínio dele consegue mandar um POST com o cookie. Por isso
// todo pedido que muda estado (método diferente de GET, HEAD e OPTIONS) precisa vir da mesma origem.
//
// Regra:
// 1. Com `Sec-Fetch-Site` (todo navegador atual manda): só `same-origin` passa. `same-site` é
//    justamente o caso do outro subdomínio, e `cross-site` é outro site. `none` (pedido iniciado
//    pelo próprio usuário, como digitar o endereço ou abrir um favorito) também é recusado: ele só
//    acontece em navegação, e nenhuma rota de API daqui recebe navegação com POST. As telas chamam
//    as rotas por `fetch` e `sendBeacon`, que mandam `same-origin`. O login (Better Auth), os
//    avisos dos provedores (Woovi, AbacatePay, e-mail, WhatsApp) e as ações de servidor não passam
//    por estas guardas.
// 2. Sem `Sec-Fetch-Site` (navegador antigo): o `Origin`, quando vem, precisa ser a origem do
//    `SITE_URL` ou a do próprio pedido (ambiente de desenvolvimento e testes).
// 3. Sem nenhum dos dois (cliente que não é navegador, testes): passa. Um navegador sempre manda
//    pelo menos o `Origin` num POST feito por outra página, então isso não abre brecha.

const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS'])

export const MENSAGEM_DE_ORIGEM_RECUSADA =
  'Pedido recusado: ele não veio do site do PJ Closer. Recarregue a página e tente de novo.'

function origemDe(endereco: string | undefined | null): string | null {
  if (!endereco) return null
  try {
    return new URL(endereco).origin
  } catch {
    return null
  }
}

/** `true` se o pedido pode seguir; `false` se veio de outra origem. */
export function pedidoDaMesmaOrigem(requisicao: Request, siteUrl?: string | null): boolean {
  if (METODOS_SEGUROS.has(requisicao.method.toUpperCase())) return true
  const site = requisicao.headers.get('sec-fetch-site')
  if (site !== null) return site.trim().toLowerCase() === 'same-origin'
  const origem = requisicao.headers.get('origin')
  if (origem === null) return true
  // `Origin: null` (página em sandbox, redirecionamento entre sites) nunca casa.
  const aceitas = [origemDe(siteUrl), origemDe(requisicao.url)].filter(Boolean)
  return aceitas.includes(origem.trim())
}

/** Resposta 403 para o pedido de outra origem, ou `null` se ele pode seguir. */
export function recusaDeOutraOrigem(requisicao: Request, siteUrl?: string | null): Response | null {
  if (pedidoDaMesmaOrigem(requisicao, siteUrl)) return null
  return Response.json(
    { erro: MENSAGEM_DE_ORIGEM_RECUSADA },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}
