// A cota de busca do mês (T43): quanto já foi usado, o aviso a partir de 80% e o recado de cota
// esgotada. A conta sem cota (fundador) não vê nada.
import {
  dataDaRenovacao,
  mensagemDeAvisoDaCota,
  mensagemDeCotaEsgotada,
  type SituacaoDaCota,
} from '@shared/cotas/busca'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BarraDeProgresso } from '@/components/base/pecas'

export function IndicadorDaCota({ cota }: { cota: SituacaoDaCota }) {
  if (cota.nivel === 'ilimitada' || cota.percentual === null) return null

  if (cota.nivel === 'esgotada') {
    return (
      <AvisoFixo tom="atencao" titulo="As buscas deste mês acabaram">
        {mensagemDeCotaEsgotada(cota)}
      </AvisoFixo>
    )
  }

  const aviso = mensagemDeAvisoDaCota(cota)
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p>
          Buscas do mês: <span className="font-semibold">{cota.percentual}% usadas</span>
        </p>
        <p className="text-muted-foreground">Renova em {dataDaRenovacao(cota.renovaEm)}</p>
      </div>
      <BarraDeProgresso valor={cota.percentual} rotulo="Uso das buscas do mês" />
      {aviso ? (
        <AvisoFixo tom="atencao" titulo="As buscas do mês estão acabando">
          {aviso} As buscas que você já fez continuam disponíveis em &quot;Buscas anteriores&quot;.
        </AvisoFixo>
      ) : null}
    </div>
  )
}
