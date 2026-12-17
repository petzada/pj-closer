// /admin/ajustes/bloqueio (Ajustes › Bloqueio): consulta, listagem e remoção de números da lista de bloqueio global. Só o
// fundador.
import { exigirFundador } from '@/lib/sessao'
import { historico, painel } from '../../_componentes/painel'
import { paginaDaUrl } from '../../_componentes/formatos'
import { TelaDeBloqueio } from '../../_componentes/telas'

export default async function Bloqueio({
  searchParams,
}: {
  searchParams: Promise<{ pagina?: string | string[]; telefone?: string | string[] }>
}) {
  const { ambiente, contaId } = await exigirFundador()
  const { repo } = painel(ambiente.DB)
  const pedido = await searchParams
  const telefone = (Array.isArray(pedido.telefone) ? pedido.telefone[0] : pedido.telefone)?.trim()

  const [bloqueios, bloqueio, acoes] = await Promise.all([
    repo.bloqueiosRecentes({ pagina: paginaDaUrl(pedido.pagina) }),
    telefone ? repo.consultarBloqueio(telefone) : null,
    historico(ambiente.DB, contaId).recentes({ tipos: ['remover_bloqueio'], limite: 10 }),
  ])
  return (
    <TelaDeBloqueio
      bloqueios={bloqueios}
      consulta={telefone ? { telefone, bloqueio } : null}
      acoes={acoes}
    />
  )
}
