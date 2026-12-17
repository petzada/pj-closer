// Convidar para a equipe (`equipe.html`, quadro 02): o e-mail e o papel (responsável já vem
// marcado; o gestor convidado não exclui a conta). Só o gestor convida.
import type { Metadata } from 'next'

import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { exigirGestor } from '@/lib/sessao'
import { FormularioDoConvite } from './formulario'

export const metadata: Metadata = { title: 'Convidar para a equipe' }

export default async function Convidar() {
  await exigirGestor({ voltar: '/equipe/convidar' })
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina
        titulo="Convidar para a equipe"
        voltar={{ href: '/equipe', rotulo: 'Equipe' }}
      />
      <FormularioDoConvite />
    </Pagina>
  )
}
