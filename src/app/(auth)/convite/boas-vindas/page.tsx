// Boas-vindas do responsável (`equipe.html`, quadro 05): abre logo depois do aceite.
import type { Metadata } from 'next'
import Link from 'next/link'
import { CheckIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import { lerPassosDoResponsavel } from '../passos'
import { SeloDoPapel, TelaDoConvite, TituloDoConvite } from '../pecas'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Boas-vindas' }

const O_QUE_MUDA = [
  'Você recebe um aviso no WhatsApp quando uma empresa quer conversar.',
  'As reuniões marcadas caem na sua agenda.',
  'Você vê a ficha da empresa, assume a conversa e marca o resultado.',
]

export default async function BoasVindas() {
  const { empresa } = await lerPassosDoResponsavel('/convite/boas-vindas')
  return (
    <TelaDoConvite
      rotulo={empresa}
      pe={
        <Link href="/convite/whatsapp" className={buttonVariants()}>
          Começar
        </Link>
      }
    >
      <div className="grid gap-3">
        <SeloDoPapel papel="responsavel" />
        <TituloDoConvite>
          {empresa
            ? `Você entrou na equipe da ${empresa} como responsável`
            : 'Você entrou na equipe como responsável'}
        </TituloDoConvite>
      </div>
      <ul className="grid gap-2.5">
        {O_QUE_MUDA.map((frase) => (
          <li key={frase} className="flex gap-2.5 text-base">
            <CheckIcon aria-hidden="true" className="text-sucesso mt-0.5 size-5 shrink-0" />
            {frase}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-base">
        Faltam dois passos: seu WhatsApp e sua agenda.
      </p>
    </TelaDoConvite>
  )
}
