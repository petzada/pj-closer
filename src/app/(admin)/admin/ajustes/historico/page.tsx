// /admin/ajustes/historico: Ajustes › Histórico (`design/telas/admin-novo.html`, quadro 34). As
// últimas ações feitas no painel; o histórico de uma conta fica na aba Histórico dela. Só o
// fundador.
import { exigirFundador } from '@/lib/sessao'
import { ListaDoHistorico } from '../../_componentes/historico'
import { historico } from '../../_componentes/painel'
import { CabecaDaSecao } from '../../_componentes/pecas'

export const dynamic = 'force-dynamic'

export default async function Historico() {
  const { ambiente, contaId } = await exigirFundador()
  const acoes = await historico(ambiente.DB, contaId).recentes({ limite: 50 })
  return (
    <>
      <CabecaDaSecao titulo="Histórico">As últimas ações feitas no painel.</CabecaDaSecao>
      <ListaDoHistorico acoes={acoes} vazio="Nenhuma ação feita no painel ainda." />
    </>
  )
}
