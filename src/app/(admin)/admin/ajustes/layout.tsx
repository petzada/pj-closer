// Ajustes do painel (`design/telas/admin-novo.html`, capítulo 6), só no computador: a lista de
// seções à esquerda e o conteúdo à direita. Só o fundador (cada página confere de novo).
import type { ReactNode } from 'react'

import { exigirFundador } from '@/lib/sessao'
import { SecoesDosAjustes } from '../_componentes/ajustes'
import { Cabeca, SoNoComputador } from '../_componentes/pecas'

export default async function LayoutDosAjustes({ children }: { children: ReactNode }) {
  const fundador = await exigirFundador()
  void fundador
  return (
    <SoNoComputador>
      <Cabeca titulo="Ajustes" />
      <div className="grid grid-cols-[230px_minmax(0,1fr)] gap-10">
        <SecoesDosAjustes />
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
    </SoNoComputador>
  )
}
