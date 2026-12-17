import type { Metadata } from 'next'

import { TERMOS_DE_USO } from '@/content/legal/termos'
import { Documento } from '../documento'

export const metadata: Metadata = {
  title: 'Termos de uso',
  description: 'O combinado entre você e o PJ Closer: o que ele faz, os riscos e as regras de uso.',
}

export default function Termos() {
  return <Documento documento={TERMOS_DE_USO} />
}
