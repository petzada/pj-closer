// O número de um vendedor (estado, conexão guiada, pausa e troca de número): a mesma tela de
// "Número", para o vendedor da URL, conferido contra a conta da sessão.
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeftIcon } from 'lucide-react'

import { TelaDoNumero } from '@/app/(app)/numero/tela-do-numero'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { vendedorDaConta } from '@/lib/vendedor-atual'

export const metadata: Metadata = { title: 'Número do vendedor' }

export default async function NumeroDoVendedor({
  params,
}: {
  params: Promise<{ vendedorId: string }>
}) {
  const { vendedorId } = await params
  const sessao = await exigirContaPronta({
    assinatura: 'qualquer',
    voltar: `/vendedores/${encodeURIComponent(vendedorId)}/numero`,
  })
  const vendedor = await vendedorDaConta(sessao.ambiente.DB, sessao.contaId, vendedorId)
  if (!vendedor || vendedor.estado === 'encerrado') notFound()
  if (vendedor.estado === 'criando') redirect(`/vendedores/${vendedor.id}/criar`)
  // Sem assinatura em dia, conectar não é possível: a tela "Número" explica e leva a assinar.
  if ((await acessoDaSessao(sessao)) !== 'completo') redirect('/numero')

  return (
    <TelaDoNumero
      sessao={sessao}
      vendedor={vendedor}
      antes={
        <Link
          href={`/vendedores/${vendedor.id}`}
          className="text-muted-foreground hover:text-foreground active:text-foreground focus-visible:ring-ring mb-1 -ml-1 inline-flex h-11 items-center gap-1.5 rounded-md px-1 text-base font-medium outline-none focus-visible:ring-2"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
          {vendedor.nome}
        </Link>
      }
    />
  )
}
