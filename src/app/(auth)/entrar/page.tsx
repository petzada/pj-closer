// Tela de login: só Google. Quem já está logado vai direto para a área logada (ou para o destino
// pedido, ver `destino.ts`). Dentro do navegador embutido do Instagram ou do Facebook o Google não
// deixa entrar: a tela pede para abrir no navegador do aparelho (`navegador-embutido.ts`). Quem
// pediu a exclusão da conta e entra de novo dentro do prazo vê quando ela será apagada e pode
// mantê-la (`conta-em-exclusao.tsx`). Quem teve o acesso à conta removido vê o aviso (E1).
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { apagamentoDaExclusao } from '@shared/contratos/exclusao'
import {
  MENSAGEM_DE_ACESSO_REMOVIDO,
  ROTA_INICIAL,
  acessoRemovido,
  contaEmExclusao,
  sessaoAtual,
} from '@/lib/sessao'
import { AbraNoNavegador } from './abra-no-navegador'
import { ContaEmExclusao } from './conta-em-exclusao'
import { CAMINHO_DO_CONVITE } from '@shared/conta/convite'
import { MENSAGEM_DO_ACEITE, aceiteDoMotivo } from '../convite/mensagens'
import { destinoDoLogin } from './destino'
import { navegadorEmbutido } from './navegador-embutido'
import { TelaDeEntrar } from './tela-de-entrar'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Entrar' }

/**
 * Dentro do navegador de um app (Instagram, WhatsApp), o Google recusa o login: a tela pede para
 * abrir no navegador. `null` fora dele. `?navegador=1`: a pessoa disse que quer tentar aqui mesmo
 * (reconhecida por engano).
 */
async function telaDoNavegadorEmbutido(
  parametros: Record<string, string | string[] | undefined>,
  destino: string,
) {
  const cabecalhos = await headers()
  const app = parametros.navegador === '1' ? null : navegadorEmbutido(cabecalhos.get('user-agent'))
  if (!app) return null
  const comDestino = destino === ROTA_INICIAL ? '' : `destino=${encodeURIComponent(destino)}`
  return (
    <AbraNoNavegador
      app={app}
      caminho={`/entrar${comDestino ? `?${comDestino}` : ''}`}
      entrarAqui={`/entrar?navegador=1${comDestino ? `&${comDestino}` : ''}`}
    />
  )
}

export default async function Entrar({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const parametros = await searchParams
  const destino = destinoDoLogin(parametros.destino, ROTA_INICIAL)

  // Volta do link do convite (E1.3), ou ida para ele: sem `sessaoAtual()`, que criaria conta
  // própria para o login novo do convidado. O aviso diz o resultado do aceite; fora o aceite, o
  // botão volta ao mesmo link (outro Google). O navegador embutido é conferido antes, como no login
  // comum (o Google recusa entrar por ele).
  const aceite = aceiteDoMotivo(parametros.motivo)
  if (aceite || CAMINHO_DO_CONVITE.test(destino)) {
    const abraNoNavegador = await telaDoNavegadorEmbutido(parametros, destino)
    if (abraNoNavegador) return abraNoNavegador
    return (
      <TelaDeEntrar
        destino={destino}
        aviso={aceite ? MENSAGEM_DO_ACEITE[aceite] : null}
        avisoBom={aceite === 'aceito'}
      />
    )
  }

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

  const abraNoNavegador = await telaDoNavegadorEmbutido(parametros, destino)
  if (abraNoNavegador) return abraNoNavegador

  // Login removido da conta (E1): as guardas mandam para `/entrar?motivo=removido`. A marca no
  // endereço vale também depois de sair; `acessoRemovido()` cobre quem chega aqui direto.
  const removido = parametros.motivo === 'removido' || (await acessoRemovido())
  return <TelaDeEntrar destino={destino} aviso={removido ? MENSAGEM_DE_ACESSO_REMOVIDO : null} />
}
