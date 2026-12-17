// Passo 2 de 2 do responsável (`equipe.html`, quadros 07 e 10): conectar o Google Agenda. A
// conexão é do E6 (`ROTA_PARA_CONECTAR_A_AGENDA`, `shared/contratos/agenda.ts`): o botão leva a
// ela, que volta para cá com `?voltou=1`. Voltar sem agenda conectada é o quadro 10 (o Google não
// liberou o acesso). "Fazer depois" segue para o fim, com a agenda não conectada.
import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { Badge } from '@/components/ui/badge'
import { enderecoParaConectarAAgenda } from '@shared/contratos/agenda'
import { Button, buttonVariants } from '@/components/ui/button'
import { CONEXAO_DA_AGENDA_PRONTA, lerPassosDoResponsavel } from '../passos'
import { TelaDoConvite, TituloDoConvite } from '../pecas'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Sua agenda' }

export default async function Agenda({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const voltou = (await searchParams).voltou === '1'
  const { agendaConectada, emailDaAgenda } = await lerPassosDoResponsavel(
    voltou ? '/convite/agenda?voltou=1' : '/convite/agenda',
  )
  if (agendaConectada) redirect('/convite/pronto')
  const naoConectou = voltou

  return (
    <TelaDoConvite rotulo="2 de 2">
      <div className="grid gap-2">
        <TituloDoConvite>Conecte sua agenda do Google</TituloDoConvite>
        <p className="text-muted-foreground text-base">
          As reuniões são marcadas nos seus horários livres e caem direto nela.
        </p>
      </div>
      {naoConectou ? (
        <div role="alert" className="bg-perigo-claro rounded-xl p-4 text-base">
          <strong>A agenda não conectou.</strong> O Google não liberou o acesso. Tente de novo e
          aceite a permissão da agenda.
        </div>
      ) : null}
      <div className="border-border flex items-center justify-between gap-3 rounded-xl border p-4">
        <div className="min-w-0">
          <p className="font-semibold">Google Agenda</p>
          <p className="text-muted-foreground truncate text-base">{emailDaAgenda}</p>
        </div>
        <Badge variant={naoConectou ? 'atencao' : 'neutro'}>
          {naoConectou ? 'não conectou' : 'não conectada'}
        </Badge>
      </div>
      {CONEXAO_DA_AGENDA_PRONTA ? null : (
        <p id="agenda-em-breve" className="text-muted-foreground text-base">
          A conexão da agenda chega em breve. Por enquanto, siga em &quot;Fazer depois&quot;.
        </p>
      )}
      {naoConectou ? null : (
        <div role="note" className="bg-muted rounded-xl p-4 text-base">
          <strong>Sem agenda, você não recebe reuniões.</strong> Elas vão para outra pessoa da
          equipe até você conectar. Dá para conectar depois.
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {CONEXAO_DA_AGENDA_PRONTA ? (
          // Navegação de verdade (não `Link`): a rota do E6 leva ao Google.
          <a
            href={enderecoParaConectarAAgenda('/convite/agenda?voltou=1')}
            className={buttonVariants()}
          >
            {naoConectou ? 'Tentar de novo' : 'Conectar Google Agenda'}
          </a>
        ) : (
          <Button type="button" disabled aria-describedby="agenda-em-breve">
            Conectar Google Agenda
          </Button>
        )}
        <Link href="/convite/pronto" className={buttonVariants({ variant: 'ghost' })}>
          Fazer depois
        </Link>
      </div>
    </TelaDoConvite>
  )
}
