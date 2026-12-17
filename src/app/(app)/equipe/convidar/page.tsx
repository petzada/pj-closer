// Convidar responsável (`equipe.html`, quadro 02). Só o gestor. Convite só de responsável (o de
// gestor fica bloqueado até a decisão do fundador, E1.2).
import type { Metadata } from 'next'

import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { exigirGestor } from '@/lib/sessao'
import { FormularioDoConvite } from './formulario'

export const metadata: Metadata = { title: 'Convidar responsável' }

export default async function Convidar() {
  await exigirGestor({ voltar: '/equipe/convidar' })
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina
        titulo="Convidar responsável"
        voltar={{ href: '/equipe', rotulo: 'Equipe' }}
      />
      <FormularioDoConvite />
    </Pagina>
  )
}
