// Painel do fundador: só a conta do fundador entra; para as demais a rota não existe (404).
// O layout não protege as páginas sozinho: cada página chama `exigirFundador()` de novo.
// Casca do painel redesenhado (`design/telas/admin-novo.html`): barra lateral com 5 itens no
// computador; no celular, o topo e a barra de baixo com Para fazer, Contas e Suporte. Sem a ilustração.
import type { ReactNode } from 'react'
import type { Metadata } from 'next'

import { FaixaSemConexao } from '@/components/base/faixa-sem-conexao'
import { Toaster } from '@/components/ui/sonner'
import { filaParaFazer } from '@shared/db/repos/admin/fila'
import { exigirFundador } from '@/lib/sessao'
import {
  BarraDoPainelNoCelular,
  LateralDoPainel,
  TopoDoPainelNoCelular,
  type Contadores,
} from './admin/_componentes/casca'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Painel do fundador', robots: { index: false } }

/** Contadores do menu; se a fila não carregar, o menu sai sem eles (a tela mostra o erro). */
async function contadores(d1: Parameters<typeof filaParaFazer>[0]): Promise<Contadores> {
  try {
    const fila = await filaParaFazer(d1, Date.now())
    const suporte = fila.itens.find((item) => item.tipo === 'suporte')
    return {
      paraFazer: fila.itens.length,
      suporte: suporte?.tipo === 'suporte' ? suporte.suporte.esperando : 0,
    }
  } catch {
    return { paraFazer: 0, suporte: 0 }
  }
}

export default async function LayoutDoAdmin({ children }: { children: ReactNode }) {
  const { ambiente, usuario } = await exigirFundador()
  const totais = await contadores(ambiente.DB)

  return (
    <div className="bg-background min-h-dvh">
      <LateralDoPainel contadores={totais} nome={usuario.nome} />
      <TopoDoPainelNoCelular nome={usuario.nome} />
      <div className="flex min-h-dvh flex-col lg:pl-64">
        <FaixaSemConexao />
        <main className="flex flex-1 flex-col gap-[22px] px-[18px] pt-1 pb-28 lg:px-12 lg:pt-[34px] lg:pb-10">
          {children}
        </main>
      </div>
      <BarraDoPainelNoCelular contadores={totais} />
      <Toaster />
    </div>
  )
}
