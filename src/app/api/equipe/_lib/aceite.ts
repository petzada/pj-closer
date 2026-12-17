// Tratador do aceite do convite por botão (`POST /api/equipe/convite/aceitar`). A rota confere a
// origem e lê o login; o teste chama direto, com o D1 em memória.
//
// Corpo `{ conta, token }` (os dois pedaços do link `/convite/<conta>/<token>`).
// → 200 `{ resultado: 'aceito', papel }`: o login ficou ativo na conta (ou já estava).
// → 401 sem login.
// → 409 `{ resultado, erro }`: convite inválido, vencido, de outro e-mail, e-mail sem confirmação
//   ou login que já tem conta. A tela mostra o quadro 11 ou o 12 de `equipe.html`.
import { z } from 'zod'
import type { D1Database } from '@cloudflare/workers-types'
import { aceitarConvite, conferirConvite } from '@shared/conta/equipe'
import type { Instante } from '@shared/contratos/tempo'
import { MENSAGEM_DO_ACEITE } from '@/app/(auth)/convite/mensagens'
import { erro, lerCorpo } from '../../onboarding/_lib/http'

const CORPO = z.object({
  conta: z.string().max(64),
  token: z.string().max(64),
})

const SEM_CACHE = { 'Cache-Control': 'no-store' }

export async function aceitarPeloBotao(
  requisicao: Request,
  dependencias: {
    d1: D1Database
    agora: Instante
    login: { id: string; email: string; emailVerificado: boolean } | null
  },
): Promise<Response> {
  if (!dependencias.login) return erro(401, 'Entre com o Google para aceitar o convite.')
  const lido = await lerCorpo(requisicao, CORPO)
  if (!lido.ok) return lido.resposta
  const pedido = {
    contaId: lido.dados.conta,
    token: lido.dados.token,
    login: dependencias.login.id,
    emailDoLogin: dependencias.login.email,
    emailVerificado: dependencias.login.emailVerificado,
  }
  const resultado = await aceitarConvite(dependencias, pedido)
  if (resultado !== 'aceito') {
    return Response.json(
      { resultado, erro: MENSAGEM_DO_ACEITE[resultado] },
      { status: 409, headers: SEM_CACHE },
    )
  }
  const conferido = await conferirConvite(dependencias, pedido)
  return Response.json(
    { resultado, papel: 'papel' in conferido ? conferido.papel : null },
    { headers: SEM_CACHE },
  )
}
