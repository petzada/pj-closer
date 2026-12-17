// /admin/ajustes/emails: Ajustes › Campanhas de e-mail. A recuperação de quem criou a conta e não
// assinou (chave, números e quem assinou pela oferta) e o e-mail da novidade da Receita (chave,
// prévias e números). Os números resumidos ficam também em Números › E-mails e indicações. Só o
// fundador.
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { resumoDaNovidade } from '@shared/db/repos/novidade-da-receita/novidade-da-receita'
import { resumoDaRecuperacao } from '@shared/db/repos/recuperacao/recuperacao'
import { exigirFundador } from '@/lib/sessao'
import { SecaoDaNovidade } from '../../_componentes/novidade-da-receita'
import { CabecaDaSecao } from '../../_componentes/pecas'
import { ChaveDaCampanha } from '../../_componentes/recuperacao'
import { TelaDaRecuperacao } from '../../_componentes/tela-da-recuperacao'

export const dynamic = 'force-dynamic'

export default async function CampanhasDeEmail() {
  const { ambiente } = await exigirFundador()
  const [resumo, novidade] = await Promise.all([
    resumoDaRecuperacao(ambiente.DB),
    resumoDaNovidade(ambiente.DB),
  ])
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CabecaDaSecao titulo="Recuperação">
          Oferta de desconto por e-mail para quem criou a conta e não assinou: 20% depois de 30
          minutos e, se não assinar, 25% como última oferta.
        </CabecaDaSecao>
        <ChaveDaCampanha ligada={resumo.ligada} />
      </div>
      {resumo.ligada ? null : (
        <AvisoFixo tom="atencao" titulo="A campanha está desligada">
          Nenhuma oferta nova abre e os e-mails que estavam na fila não saem. Quem já tem desconto
          continua vendo o preço com desconto até a oferta vencer.
        </AvisoFixo>
      )}
      <TelaDaRecuperacao resumo={resumo} />
      <SecaoDaNovidade resumo={novidade} />
    </>
  )
}
