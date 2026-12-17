// /admin/numeros: Números › Receita (`design/telas/admin-novo.html`, quadro 25). MRR, pagantes,
// receita do mês, churn (em atenção acima de 8%), receita perdida e adicionais. Só o fundador.
import { mesDeBrasilia } from '@shared/custo/precos'
import { exigirFundador } from '@/lib/sessao'
import { TentarDeNovo } from '../_componentes/atualizador'
import { AbaReceita, TelaDeNumeros } from '../_componentes/numeros'
import { painel } from '../_componentes/painel'
import { RecadoDeErro } from '../_componentes/pecas'

export const dynamic = 'force-dynamic'

export default async function NumerosDaReceita() {
  const { ambiente } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const mes = mesDeBrasilia(agora)
  const geral = await repo.visaoGeral(agora).catch((erro: unknown) => {
    console.error('painel: a receita não carregou', erro)
    return null
  })
  return (
    <TelaDeNumeros aba="receita" mes={mes}>
      {geral ? (
        <AbaReceita geral={geral} />
      ) : (
        <RecadoDeErro titulo="Não deu para carregar os números" acao={<TentarDeNovo />}>
          Pode ser a sua internet ou um problema do nosso lado.
        </RecadoDeErro>
      )}
    </TelaDeNumeros>
  )
}
