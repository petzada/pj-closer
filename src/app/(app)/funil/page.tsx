// O funil: as mesmas conversas e as mesmas ações de /conversas, por estágio, do "na fila" ao
// "fechado" e "perdido".
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { caminhoComQuery } from '@/lib/acesso'
import { exigirContaPronta } from '@/lib/sessao'

import { ExportarPlanilha } from '../conversas/_componentes/exportar-planilha'
import { Quadro } from './_componentes/quadro'

export const metadata: Metadata = { title: 'Funil' }

export default async function Funil({
  searchParams,
}: {
  searchParams: Promise<{ conversa?: string | string[] }>
}) {
  // O novo aceite dos termos devolve a pessoa a este endereço, com a query.
  const voltar = caminhoComQuery('/funil', await searchParams)
  await exigirContaPronta({ voltar })
  // Link direto para uma conversa (tela inicial, aviso de passagem): a conversa abre em
  // Conversas, que é onde ela é lida e respondida.
  const { conversa } = await searchParams
  const id = Array.isArray(conversa) ? conversa[0] : conversa
  if (id) redirect(`/conversas?conversa=${encodeURIComponent(id)}`)

  return (
    <Pagina largura="larga">
      <CabecalhoDePagina
        titulo="Funil"
        descricao="Em que ponto cada empresa está, da primeira mensagem do PJ Closer até a venda."
        voltar={{ href: '/conversas', rotulo: 'Conversas' }}
        acoes={<ExportarPlanilha className="-ml-4 sm:-mr-4 sm:ml-0" />}
      />
      <Quadro />
    </Pagina>
  )
}
