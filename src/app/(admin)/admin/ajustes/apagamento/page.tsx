// /admin/ajustes/apagamento (Ajustes › Apagamento): pedido de apagamento de uma empresa abordada (LGPD). Busca pelo telefone ou
// pelo CNPJ, mostra o que sai de cada conta e apaga com confirmação. Só o fundador.
import { exigirFundador } from '@/lib/sessao'
import { alvoDoApagamento, repositorioDoApagamento } from '@shared/db/repos/admin/apagamento'
import { historico } from '../../_componentes/painel'
import { TelaDoApagamento } from '../../_componentes/telas'

export default async function Apagamento({
  searchParams,
}: {
  searchParams: Promise<{ alvo?: string | string[] }>
}) {
  const { ambiente, contaId } = await exigirFundador()
  const pedido = await searchParams
  const digitado = (Array.isArray(pedido.alvo) ? pedido.alvo[0] : pedido.alvo)?.trim() ?? ''
  const alvo = digitado ? alvoDoApagamento(digitado) : null

  const [levantamento, acoes] = await Promise.all([
    alvo ? repositorioDoApagamento(ambiente.DB, ambiente.RECEITA).levantar(alvo) : null,
    historico(ambiente.DB, contaId).recentes({ tipos: ['apagar_empresa'], limite: 10 }),
  ])
  return <TelaDoApagamento consulta={digitado ? { digitado, levantamento } : null} acoes={acoes} />
}
