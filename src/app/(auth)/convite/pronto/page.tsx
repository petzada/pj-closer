// Fim dos passos do responsável (`equipe.html`, quadro 08): o que ficou salvo e o caminho para as
// reuniões dele (E7, `src/app/(app)/reunioes/`, só com o que é dele).
import type { Metadata } from 'next'
import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { formatarTelefone } from '@shared/places/telefone'
import { lerPassosDoResponsavel } from '../passos'
import { TelaDoConvite, TituloDoConvite } from '../pecas'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Tudo pronto' }

export default async function Pronto() {
  const { empresa, whatsapp, agendaConectada, emailDaAgenda } =
    await lerPassosDoResponsavel('/convite/pronto')
  return (
    <TelaDoConvite
      rotulo={empresa}
      pe={
        <Link href="/reunioes" className={buttonVariants()}>
          Ver minhas reuniões
        </Link>
      }
    >
      <div className="grid gap-2">
        <TituloDoConvite>Tudo pronto</TituloDoConvite>
        <p className="text-muted-foreground text-base">
          Quando uma reunião for marcada para você, ela aparece nas suas reuniões e na sua agenda.
        </p>
      </div>
      <ul className="border-border divide-border divide-y rounded-xl border">
        <li className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="font-semibold">WhatsApp</p>
            <p className="text-muted-foreground text-base">
              {whatsapp ? formatarTelefone(whatsapp) : 'Não informado'}
            </p>
          </div>
          {whatsapp ? (
            <Badge variant="sucesso">salvo</Badge>
          ) : (
            <Link
              href="/convite/whatsapp"
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              Informar
            </Link>
          )}
        </li>
        <li className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="font-semibold">Google Agenda</p>
            <p className="text-muted-foreground truncate text-base">{emailDaAgenda}</p>
          </div>
          {agendaConectada ? (
            <Badge variant="sucesso">conectada</Badge>
          ) : (
            <Badge variant="atencao">não conectada</Badge>
          )}
        </li>
      </ul>
    </TelaDoConvite>
  )
}
