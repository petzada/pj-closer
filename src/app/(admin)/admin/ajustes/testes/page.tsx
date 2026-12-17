// /admin/ajustes/testes: Ajustes › Testes. O e-mail e o Telegram de teste, a base da Receita (com
// as últimas cargas) e a última execução de cada rotina do motor. Só o fundador.
import { CONTATO_DE_PRIVACIDADE } from '@/content/legal/empresa'
import { baseDaReceitaNoPainel } from '@shared/db/repos/admin/base-da-receita'
import { receitaLigada } from '@shared/db/repos/receita/chave'
import { exigirFundador } from '@/lib/sessao'
import { CartaoDaBaseDaReceita } from '../../_componentes/base-da-receita'
import { EmailDeTeste } from '../../_componentes/email-de-teste'
import { painel } from '../../_componentes/painel'
import { CabecaDaSecao } from '../../_componentes/pecas'
import { TelegramDeTeste } from '../../_componentes/recuperacao'
import { TabelaDeRotinas } from '../../_componentes/telas'

export const dynamic = 'force-dynamic'

export default async function Testes() {
  const { ambiente } = await exigirFundador()
  const { repo, agora } = painel(ambiente.DB)
  const [rotinas, base, ligada] = await Promise.all([
    repo.motor(agora),
    baseDaReceitaNoPainel(ambiente.RECEITA),
    receitaLigada(ambiente.DB),
  ])
  return (
    <>
      <CabecaDaSecao titulo="Testes">
        Confira se o e-mail e o Telegram chegam, a base da Receita e as rotinas do motor.
      </CabecaDaSecao>
      <div className="flex flex-wrap gap-2">
        <EmailDeTeste destino={CONTATO_DE_PRIVACIDADE} />
        <TelegramDeTeste />
      </div>
      <CartaoDaBaseDaReceita base={base} ligada={ligada} />
      <div>
        <h2 className="mb-2 text-lg font-bold">Rotinas do motor</h2>
        <p className="text-muted-foreground mb-3">
          Última execução de cada módulo. O último erro fica guardado até o erro seguinte.
        </p>
        <TabelaDeRotinas rotinas={rotinas} agora={agora} />
      </div>
    </>
  )
}
