// Conversas: tudo o que o PJ Closer conversou, separado por quem age, e onde o usuário assume e fecha
// a venda. O funil (`/funil`) mostra as mesmas conversas por estágio.
import { Suspense } from 'react'
import type { Metadata } from 'next'

import { estadoDoNumeroNaPilula } from '@/app/api/numero/_lib/situacao'
import { Pagina } from '@/components/base/pagina'
import { caminhoComQuery } from '@/lib/acesso'
import { acessoDaSessao, exigirContaPronta } from '@/lib/sessao'
import { variosVendedores, vendedoresAtuais, vendedoresDaTela } from '@/lib/vendedores-da-tela'

import { CaixaDeEntrada } from './_componentes/caixa'
import { EsqueletoDaCaixa } from './_componentes/esqueleto'

export const metadata: Metadata = { title: 'Conversas' }

export default async function Conversas({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // O novo aceite dos termos devolve a pessoa a este endereço (a conversa aberta vai na query).
  const voltar = caminhoComQuery('/conversas', await searchParams)
  // Nos 3 dias depois do vencimento da assinatura a pessoa ainda lê, responde, marca a venda como
  // fechada ou perdida e anota. Devolver ao PJ Closer, colocar no fluxo e o funil ficam para a
  // assinatura ativa: a tela esconde esses caminhos e explica.
  const sessao = await exigirContaPronta({ assinatura: 'leitura', voltar })
  const [acesso, numero, vendedores] = await Promise.all([
    acessoDaSessao(sessao),
    // O mesmo estado da pílula do cabeçalho, lido só do banco. Número caído trava o campo de
    // resposta; se a leitura falhar, a tela não trava nada.
    estadoDoNumeroNaPilula(sessao.ambiente.DB, sessao.contaId).catch(() => 'conectado' as const),
    // Com mais de um vendedor a tela abre em "Todos" e filtra pelo `?vendedor=` do endereço.
    vendedoresDaTela(sessao.ambiente.DB, sessao.contaId).catch(() => []),
  ])
  return (
    <Pagina largura="cheia">
      {/* A tela lê a conversa aberta e os filtros do endereço. */}
      <Suspense fallback={<EsqueletoDaCaixa />}>
        <CaixaDeEntrada
          somenteLeitura={acesso !== 'completo'}
          numero={numero}
          vendedores={
            variosVendedores(vendedores)
              ? vendedoresAtuais(vendedores).map(({ id, nome }) => ({ id, nome }))
              : []
          }
        />
      </Suspense>
    </Pagina>
  )
}
