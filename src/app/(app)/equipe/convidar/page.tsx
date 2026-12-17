// Convidar responsável (`equipe.html`, quadro 02). Só o gestor. A tela convida responsável; o
// convite de gestor está liberado na rota (`papel: 'gestor'`, decisão do fundador), e a escolha do
// papel entra na tela quando o mockup a tiver.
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
