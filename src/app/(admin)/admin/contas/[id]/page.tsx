// /admin/contas/<id>: uma conta em números e estados (sem conversas nem perfil de oferta), com o
// resumo, o botão "Ações" e as abas (`?aba=`). Só o fundador.
import { exigirFundador } from '@/lib/sessao'
import { ABAS_DA_CONTA, ContaInexistente, TelaDaConta } from '../../_componentes/conta'
import { historico, painel } from '../../_componentes/painel'

export default async function Conta({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ aba?: string | string[] }>
}) {
  const { ambiente, contaId } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const { id } = await params
  const pedida = (await searchParams).aba
  const aba = ABAS_DA_CONTA.find((a) => a === (Array.isArray(pedida) ? pedida[0] : pedida))
  const [detalhe, acoes] = await Promise.all([
    repo.detalheDaConta(id, agora),
    historico(ambiente.DB, contaId).recentes({ contaAlvo: id, limite: 25 }),
  ])
  if (!detalhe) return <ContaInexistente />
  return <TelaDaConta detalhe={detalhe} acoes={acoes} aba={aba ?? 'cobranca'} agora={agora} />
}
