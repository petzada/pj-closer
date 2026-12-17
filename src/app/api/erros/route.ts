// POST /api/erros: erro do navegador para o Sentry, de qualquer página (com ou sem login). Só aceita
// pedido do próprio site. Ver `./tratador.ts`.
import { ambiente } from '@/lib/ambiente'
import { relatarAoSentry } from '@/lib/erros'
import { pedidoDaMesmaOrigem } from '@/lib/mesma-origem'
import { sessaoAtual } from '@/lib/sessao'
import { receberErroDoNavegador } from './tratador'

/**
 * O `fetch` do navegador sempre manda `Origin` num POST (e o atual, `Sec-Fetch-Site`). Pedido sem
 * nenhum dos dois não veio da página: aqui, sem login, ele é recusado (nas outras rotas a guarda
 * deixa passar, porque lá a sessão já barra quem não é navegador).
 */
function veioDeNavegador(requisicao: Request): boolean {
  return requisicao.headers.has('origin') || requisicao.headers.has('sec-fetch-site')
}

export async function POST(requisicao: Request): Promise<Response> {
  if (!veioDeNavegador(requisicao) || !pedidoDaMesmaOrigem(requisicao, ambiente().SITE_URL)) {
    return new Response(null, { status: 403 })
  }
  let contaId: string | null = null
  try {
    contaId = (await sessaoAtual())?.contaId ?? null
  } catch {
    // Sessão ilegível: vale como sem login.
  }
  return receberErroDoNavegador(requisicao, {
    contaId,
    ip: requisicao.headers.get('cf-connecting-ip'),
    agora: Date.now(),
    relatar: relatarAoSentry,
  })
}
