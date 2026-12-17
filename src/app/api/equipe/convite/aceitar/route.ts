// POST /api/equipe/convite/aceitar `{ conta, token }`: o botão "Aceitar convite" da tela de
// confirmação (`equipe.html`, quadro 04; RF3, E1.3). Contrato em `../../_lib/aceite.ts`.
//
// Sem `comConta`: o convidado ainda não é da conta, e a sessão criaria conta própria para o login
// novo antes do aceite. O login sai direto da biblioteca (Better Auth), e a origem é conferida aqui
// como nas guardas (`src/lib/mesma-origem.ts`), contra CSRF.
import { headers } from 'next/headers'
import { ambiente } from '@/lib/ambiente'
import { obterAuth } from '@/lib/auth'
import { recusaDeOutraOrigem } from '@/lib/mesma-origem'
import { aceitarPeloBotao } from '../../_lib/aceite'

export async function POST(requisicao: Request): Promise<Response> {
  const env = ambiente()
  const recusa = recusaDeOutraOrigem(requisicao, env.SITE_URL)
  if (recusa) return recusa
  const login = await obterAuth().api.getSession({ headers: await headers() })
  return aceitarPeloBotao(requisicao, {
    d1: env.DB,
    agora: Date.now(),
    login: login
      ? {
          id: login.user.id,
          email: login.user.email,
          emailVerificado: login.user.emailVerified === true,
        }
      : null,
  })
}
