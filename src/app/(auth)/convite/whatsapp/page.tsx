// Passo 1 de 2 do responsável (`equipe.html`, quadros 06 e 09): o WhatsApp, só celular do Brasil.
import type { Metadata } from 'next'

import { formatarTelefone } from '@shared/places/telefone'
import { lerPassosDoResponsavel } from '../passos'
import { TelaDoConvite } from '../pecas'
import { FormularioDoWhatsapp } from './formulario'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Seu WhatsApp' }

export default async function Whatsapp() {
  const { whatsapp } = await lerPassosDoResponsavel('/convite/whatsapp')
  return (
    <TelaDoConvite rotulo="1 de 2">
      <FormularioDoWhatsapp inicial={whatsapp ? formatarTelefone(whatsapp) : ''} />
    </TelaDoConvite>
  )
}
