import { EsqueletoDeBloco } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'
import { TITULO_DA_BUSCA } from './textos'

/** O formulário de Buscar em esqueleto: o seletor, os dois campos com rótulo e o botão. */
export default function CarregandoBuscar() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo={TITULO_DA_BUSCA} />
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-[52px] rounded-full" />
        <EsqueletoDeBloco className="h-[84px] rounded-lg" />
        <EsqueletoDeBloco className="h-[108px] rounded-lg" />
        <EsqueletoDeBloco className="h-12 rounded-full" />
      </div>
    </Pagina>
  )
}
