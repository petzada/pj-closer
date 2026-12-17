// Tela Suporte (`/ajuda`): a navegação, o chat e as telas de pagamento apontam para cá.
// TODO(E11.2): dublê. A central de ajuda com os guias ainda não chegou; por enquanto a tela só
// leva ao chat de suporte e ao WhatsApp de suporte.
import type { Metadata } from 'next'
import Link from 'next/link'

import { buttonVariants } from '@/components/ui/button'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { LINK_DO_SUPORTE, LINK_DO_WHATSAPP_DE_SUPORTE } from '@/components/base/suporte'
import { exigirConta } from '@/lib/sessao'

export const metadata: Metadata = { title: 'Suporte' }

export default async function PaginaDeAjuda() {
  await exigirConta()

  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina
        titulo="Suporte"
        descricao="A central de ajuda, com os guias passo a passo, está chegando. Enquanto isso, fale com a gente pelo chat."
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        <Link href={LINK_DO_SUPORTE} className={buttonVariants()}>
          Abrir o chat de suporte
        </Link>
        <a
          href={LINK_DO_WHATSAPP_DE_SUPORTE}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'outline' })}
        >
          Falar no WhatsApp de suporte
        </a>
      </div>
    </Pagina>
  )
}
