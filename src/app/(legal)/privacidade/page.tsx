import type { Metadata } from 'next'

import { POLITICA_DE_PRIVACIDADE } from '@/content/legal/privacidade'
import { Documento } from '../documento'

export const metadata: Metadata = {
  title: 'Política de privacidade',
  description:
    'Quais dados o PJ Closer trata, com quem compartilha, por quanto tempo e seus direitos.',
}

export default function Privacidade() {
  return <Documento documento={POLITICA_DE_PRIVACIDADE} />
}
