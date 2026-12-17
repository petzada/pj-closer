// /convite/<conta>/<token>: o link do e-mail do convite (RF3, E1.3; `equipe.html`, quadros 04, 11
// e 12). Abrir o link não aceita nada: a tela mostra o convite e o aceite é o botão "Aceitar
// convite" (`POST /api/equipe/convite/aceitar`, com a origem conferida).
//
// Sem login, vai ao `/entrar` levando o próprio link como destino; o Google devolve a pessoa aqui.
// Lê o login direto da biblioteca, sem `sessaoAtual()`: a sessão criaria conta própria para o login
// novo antes do aceite. Nada de token, e-mail ou conta no log.
import type { Metadata } from 'next'
import Link from 'next/link'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { buttonVariants } from '@/components/ui/button'
import { ambiente } from '@/lib/ambiente'
import { obterAuth } from '@/lib/auth'
import { ROTA_DE_LOGIN, ROTA_INICIAL } from '@/lib/sessao'
import { conferirConvite } from '@shared/conta/equipe'
import { loginComConvite } from '../../../entrar/destino'
import { DESTINO_DO_ACEITE, MENSAGEM_DO_ACEITE } from '../../mensagens'
import { Avatar, NOME_DO_PAPEL, SeloDoPapel, TelaDoConvite, TituloDoConvite } from '../../pecas'
import { TrocarDeConta } from '../../trocar-de-conta'
import { AceitarConvite } from './aceitar'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Convite' }

export default async function LinkDoConvite({
  params,
}: {
  params: Promise<{ conta: string; token: string }>
}) {
  const { conta, token } = await params
  const caminho = `/convite/${encodeURIComponent(conta)}/${encodeURIComponent(token)}`
  const login = await obterAuth().api.getSession({ headers: await headers() })
  if (!login) redirect(loginComConvite(ROTA_DE_LOGIN, caminho))

  const conferido = await conferirConvite(
    { d1: ambiente().DB },
    {
      contaId: conta,
      token,
      login: login.user.id,
      emailDoLogin: login.user.email,
      emailVerificado: login.user.emailVerified === true,
    },
  )

  if (conferido.situacao === 'aceito') redirect(DESTINO_DO_ACEITE[conferido.papel])

  if (conferido.situacao === 'pendente') {
    const deQuem = conferido.quemConvidou ?? 'O gestor da sua empresa'
    const daEmpresa = conferido.empresa ? `, da ${conferido.empresa},` : ''
    return (
      <TelaDoConvite>
        <div className="grid gap-3">
          <SeloDoPapel papel={conferido.papel} />
          <TituloDoConvite>
            {deQuem}
            {daEmpresa} convidou você para a equipe como {NOME_DO_PAPEL[conferido.papel]}
          </TituloDoConvite>
        </div>
        <div className="border-border flex items-center gap-3 rounded-xl border p-4">
          <Avatar texto={login.user.email} />
          <div className="min-w-0">
            <p className="text-muted-foreground text-base">Você entrou como</p>
            <p className="truncate font-semibold">{login.user.email}</p>
          </div>
        </div>
        <AceitarConvite conta={conta} token={token} destinos={DESTINO_DO_ACEITE} />
        <p className="text-muted-foreground text-base">
          Não é você?{' '}
          <TrocarDeConta destino={caminho} comoLink>
            Entre com outra conta Google
          </TrocarDeConta>
        </p>
      </TelaDoConvite>
    )
  }

  // Quadro 11: vencido ou já usado, uma tela só.
  if (conferido.situacao === 'invalido' || conferido.situacao === 'vencido') {
    return (
      <TelaDoConvite>
        <div className="grid gap-3 py-6 text-center">
          <TituloDoConvite>Esse convite não vale mais</TituloDoConvite>
          <p className="text-muted-foreground text-base">{MENSAGEM_DO_ACEITE.vencido}</p>
          <Link href={ROTA_INICIAL} className={buttonVariants({ variant: 'ghost' })}>
            Já aceitei, quero entrar
          </Link>
        </div>
      </TelaDoConvite>
    )
  }

  // Quadro 12: o login não serve para este convite (outro e-mail, e-mail sem confirmação, login que
  // já tem conta). O e-mail convidado não aparece.
  return (
    <TelaDoConvite>
      <div className="grid gap-3 py-6 text-center">
        <TituloDoConvite>
          {conferido.situacao === 'outro_email'
            ? 'Esse convite é para outro e-mail'
            : 'Esse login não serve para este convite'}
        </TituloDoConvite>
        <p className="text-muted-foreground text-base">
          Você entrou como {login.user.email}. {MENSAGEM_DO_ACEITE[conferido.situacao]}
        </p>
        <TrocarDeConta destino={caminho} />
      </div>
    </TelaDoConvite>
  )
}
