// A escolha dos agentes que ficam na descida de plano (`design/telas/descida-de-plano.html`,
// quadros 02 a 06). Só o gestor. Sem descida marcada, a página não existe. A descida marcada e a
// gravação da escolha ainda são dublês (E9.1 e #124).
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { visaoDaDescida } from '@shared/agentes/descida'

import { Pagina } from '@/components/base/pagina'
import { exigirContaPronta } from '@/lib/sessao'
import { EscolhaDaDescida } from './escolha-da-descida'

export const metadata: Metadata = { title: 'Descida de plano' }

/** A visão de agora (fora do componente: a hora do pedido não é renderização). */
function carregar(
  d1: Parameters<typeof visaoDaDescida>[0],
  contaId: Parameters<typeof visaoDaDescida>[1],
) {
  return visaoDaDescida(d1, contaId, Date.now())
}

export default async function DescidaDePlano() {
  const sessao = await exigirContaPronta({ voltar: '/agentes/descida' })
  const visao = await carregar(sessao.ambiente.DB, sessao.contaId)
  if (!visao) notFound()
  return (
    <Pagina largura="estreita">
      <EscolhaDaDescida inicial={visao} />
    </Pagina>
  )
}
