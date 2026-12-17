// /admin/numeros/custo: Números › Custo e grupos (`design/telas/admin-novo.html`, quadro 28).
// Custo do mês e de quem não pagou, as rubricas, Black Friday × preço de sempre e o câmbio. Só o
// fundador.
import { mesDeBrasilia } from '@shared/custo/precos'
import { compararGrupos } from '@shared/db/repos/admin/grupos'
import { exigirFundador } from '@/lib/sessao'
import { FormularioDoCambio } from '../../_componentes/cambio'
import { AbaCusto, TelaDeNumeros } from '../../_componentes/numeros'
import { painel } from '../../_componentes/painel'

export const dynamic = 'force-dynamic'

export default async function NumerosDoCusto() {
  const { ambiente } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const mes = mesDeBrasilia(agora)
  const [comparacao, geral] = await Promise.all([
    compararGrupos(ambiente.DB, agora, mes),
    repo.visaoGeral(agora),
  ])
  return (
    <TelaDeNumeros aba="custo" mes={mes}>
      <AbaCusto
        comparacao={comparacao}
        receitaDoMesCentavos={geral.receitaDoMesCentavos}
        cambio={
          <FormularioDoCambio
            valor={comparacao.cambio.valor}
            minimo={comparacao.cambio.minimo}
            maximo={comparacao.cambio.maximo}
          />
        }
      />
    </TelaDeNumeros>
  )
}
