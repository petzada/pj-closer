// Tela de login: só Google. Quem já está logado vai direto para a área logada (ou para o destino
// pedido, ver `destino.ts`). Dentro do navegador embutido do Instagram ou do Facebook o Google não
// deixa entrar: a tela pede para abrir no navegador do aparelho (`navegador-embutido.ts`). Quem
// pediu a exclusão da conta e entra de novo dentro do prazo vê quando ela será apagada e pode
// mantê-la (`conta-em-exclusao.tsx`).
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { apagamentoDaExclusao } from '@shared/contratos/exclusao'
import { ROTA_INICIAL, contaEmExclusao, sessaoAtual } from '@/lib/sessao'
import { AbraNoNavegador } from './abra-no-navegador'
import { ContaEmExclusao } from './conta-em-exclusao'
import { destinoDoLogin } from './destino'
import { navegadorEmbutido } from './navegador-embutido'
import { TelaDeEntrar } from './tela-de-entrar'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Entrar' }

export default async function Entrar({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const parametros = await searchParams
  const destino = destinoDoLogin(parametros.destino, ROTA_INICIAL)
  if (await sessaoAtual()) redirect(destino)

  // Logado, mas com a exclusão pedida: as guardas tratam como sem login e mandariam de volta para
  // cá sem dizer nada. Aqui a pessoa decide se mantém a conta.
  const emExclusao = await contaEmExclusao()
  if (emExclusao) {
    return (
      <ContaEmExclusao
        email={emExclusao.email}
        pedidaEm={emExclusao.exclusaoPedidaEm}
        apagaEm={apagamentoDaExclusao(emExclusao.exclusaoPedidaEm)}
        destino={destino}
      />
    )
  }

  const cabecalhos = await headers()

  // `?navegador=1`: a pessoa disse que quer tentar aqui mesmo (reconhecida por engano).
  const app = parametros.navegador === '1' ? null : navegadorEmbutido(cabecalhos.get('user-agent'))
  if (app) {
    const comDestino = destino === ROTA_INICIAL ? '' : `destino=${encodeURIComponent(destino)}`
    return (
      <AbraNoNavegador
        app={app}
        caminho={`/entrar${comDestino ? `?${comDestino}` : ''}`}
        entrarAqui={`/entrar?navegador=1${comDestino ? `&${comDestino}` : ''}`}
      />
    )
  }

  return <TelaDeEntrar destino={destino} />
}
