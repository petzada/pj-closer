// /admin/numeros/emails: Números › E-mails. Recuperação e novidade da Receita lado a lado. As
// chaves ficam em Ajustes. Só o fundador.
import { mesDeBrasilia } from '@shared/custo/precos'
import { resumoDaNovidade } from '@shared/db/repos/novidade-da-receita/novidade-da-receita'
import { resumoDaRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { exigirFundador } from '@/lib/sessao'
import { AbaEmails, TelaDeNumeros } from '../../_componentes/numeros'
import { painel } from '../../_componentes/painel'

export const dynamic = 'force-dynamic'

export default async function NumerosDosEmails() {
  const { ambiente } = await exigirFundador()
  const { agora } = painel(ambiente.DB)
  const [recuperacao, novidade] = await Promise.all([
    resumoDaRecuperacao(ambiente.DB, agora),
    resumoDaNovidade(ambiente.DB, agora),
  ])
  return (
    <TelaDeNumeros aba="emails" mes={mesDeBrasilia(agora)}>
      <AbaEmails recuperacao={recuperacao} novidade={novidade} />
    </TelaDeNumeros>
  )
}
