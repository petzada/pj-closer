// /convite/<conta>/<token>: o link do e-mail do convite (RF3, E1.3). Sem login, vai ao `/entrar`
// levando o próprio link como destino; o Google devolve a pessoa direto aqui. Com login, aceita e
// manda ao `/entrar` com o resultado. Lê o login direto da biblioteca, sem `sessaoAtual()`: a
// sessão criaria conta própria para o login novo antes do aceite (pendência da M0.6). Nada de
// token, e-mail ou conta no log.
//
// Provisório: o aceite ainda acontece ao abrir o link. Com a tela de confirmação aprovada
// (`equipe.html`, quadro 04), a página só mostra o convite (`conferirConvite`) e o aceite passa a
// ser o botão "Aceitar convite", por `POST /api/equipe/convite/aceitar`.
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { aceitarConvite } from '@shared/conta/equipe'
import { ambiente } from '@/lib/ambiente'
import { obterAuth } from '@/lib/auth'
import { ROTA_DE_LOGIN } from '@/lib/sessao'
import { loginComConvite } from '../../../entrar/destino'
import { motivoDoAceite } from '../../mensagens'

export const dynamic = 'force-dynamic'

export default async function LinkDoConvite({
  params,
}: {
  params: Promise<{ conta: string; token: string }>
}) {
  const { conta, token } = await params
  const caminho = `/convite/${encodeURIComponent(conta)}/${encodeURIComponent(token)}`
  const login = await obterAuth().api.getSession({ headers: await headers() })
  if (!login) redirect(loginComConvite(ROTA_DE_LOGIN, caminho))

  const resultado = await aceitarConvite(
    { d1: ambiente().DB, agora: Date.now() },
    {
      contaId: conta,
      token,
      login: login.user.id,
      emailDoLogin: login.user.email,
      emailVerificado: login.user.emailVerified === true,
    },
  )
  const motivo = `motivo=${motivoDoAceite(resultado)}`
  // Fora o aceite, a pessoa pode entrar com outro Google e voltar ao mesmo link.
  const volta = resultado === 'aceito' ? '' : `&destino=${encodeURIComponent(caminho)}`
  redirect(`${ROTA_DE_LOGIN}?${motivo}${volta}`)
}
