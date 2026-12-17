import { EsqueletoDeBloco } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { TITULO_DA_BUSCA } from '@/app/(app)/buscar/textos'

/** A entrada das recém-abertas em esqueleto: o seletor, a frase, o botão e a linha da cota. */
export default function CarregandoAsEmpresasNovas() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo={TITULO_DA_BUSCA} />
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-[52px] rounded-full" />
        <EsqueletoDeBloco className="h-12 rounded-lg" />
        <EsqueletoDeBloco className="h-12 rounded-full" />
        <EsqueletoDeBloco className="h-14 rounded-lg" />
      </div>
    </Pagina>
  )
}
