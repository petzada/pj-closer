// /admin/contas: busca por nome ou e-mail (em todas as contas) e os filtros Pagantes, Aguardando
// pagamento, Saíram e Todas (`design/telas/admin-novo.html`, quadros 11 a 13). Só o fundador.
import { termoDeBusca } from '@shared/db/repos/admin/admin'
import { exigirFundador } from '@/lib/sessao'
import { FILTROS_DA_TELA, TelaDeContas, type FiltroDaTela } from '../_componentes/contas'
import { paginaDaUrl } from '../_componentes/formatos'
import { painel } from '../_componentes/painel'

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor
}

export default async function Contas({
  searchParams,
}: {
  searchParams: Promise<{
    pagina?: string | string[]
    filtro?: string | string[]
    situacao?: string | string[]
    busca?: string | string[]
  }>
}) {
  const { ambiente } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const pedido = await searchParams
  const pagina = paginaDaUrl(pedido.pagina)
  const busca = termoDeBusca(primeiro(pedido.busca))
  // `?situacao=` é o endereço antigo (o filtro da lista de antes).
  const escolhido = primeiro(pedido.filtro) ?? primeiro(pedido.situacao)
  const filtro: FiltroDaTela = busca
    ? 'todas'
    : (FILTROS_DA_TELA.find((f) => f === escolhido) ?? 'pagantes')

  const [contas, ...contagens] = await Promise.all([
    busca
      ? repo.buscarContas(busca, { pagina }, agora)
      : repo.listarContas({ pagina }, agora, filtro),
    ...FILTROS_DA_TELA.map((f) => repo.listarContas({ limite: 1 }, agora, f).then((p) => p.total)),
  ])
  const totais = Object.fromEntries(
    FILTROS_DA_TELA.map((f, i) => [f, contagens[i] ?? 0]),
  ) as Record<FiltroDaTela, number>

  return (
    <TelaDeContas contas={contas} filtro={filtro} busca={busca} totais={totais} agora={agora} />
  )
}
