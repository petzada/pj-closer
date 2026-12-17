// /admin/suporte: o suporte ao vivo no painel (`design/telas/admin-novo.html`, capítulo 4). As
// conversas com os filtros presos ao título (quem espera você primeiro) e o chat ao vivo com o
// cliente. Só o fundador, que chega aqui pelo menu ou pelo link do aviso do Telegram, muitas vezes
// no celular.
import type { Metadata } from 'next'

import { exigirFundador } from '@/lib/sessao'
import { conversasNoPainel } from '@shared/db/repos/suporte/painel'
import { painel } from '../_componentes/painel'
import { TelaDoSuporte } from '../_componentes/tela-do-suporte'

export const dynamic = 'force-dynamic'
// A tela troca o título pelo número de não lidas, por exemplo "(3) Suporte · PJ Closer".
export const metadata: Metadata = { title: { absolute: 'Suporte · PJ Closer' } }

export default async function Suporte() {
  const { ambiente } = await exigirFundador()
  // O relógio vem do painel (uma vez por pedido), não de dentro do componente.
  const { agora } = painel(ambiente.DB)
  const inicial = await conversasNoPainel(ambiente.DB, agora)
  return <TelaDoSuporte inicial={inicial} agora={agora} />
}
