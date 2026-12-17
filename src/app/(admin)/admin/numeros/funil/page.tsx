// /admin/numeros/funil: Números › Funil (`design/telas/admin-novo.html`, quadros 26 e 27). Um
// funil só, do cadastro à primeira resposta, com o período preso ao título. Só o fundador.
import { funilUnico, periodoDoFunilUnico } from '@shared/db/repos/admin/funil'
import { exigirFundador } from '@/lib/sessao'
import { AbaFunil, TelaDeNumeros } from '../../_componentes/numeros'
import { painel } from '../../_componentes/painel'

export const dynamic = 'force-dynamic'

export default async function NumerosDoFunil({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string | string[] }>
}) {
  const { ambiente } = await exigirFundador()
  const { agora } = painel(ambiente.DB)
  const periodo = periodoDoFunilUnico((await searchParams).periodo)
  const funil = await funilUnico(ambiente.DB, periodo, agora)
  return (
    <TelaDeNumeros aba="funil" periodo={periodo}>
      <AbaFunil funil={funil} />
    </TelaDeNumeros>
  )
}
