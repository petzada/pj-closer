import { EsqueletoDeBloco } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'

/** Esqueleto no formato da lista: os blocos das campanhas em foco e as linhas das outras. */
export default function CarregandoCampanhas() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo="Campanhas" />
      <div role="status" aria-label="Carregando" className="grid max-w-2xl gap-2">
        <EsqueletoDeBloco className="mb-1 h-6 w-28 rounded-lg" />
        <EsqueletoDeBloco className="h-[12.5rem] rounded-2xl" />
        <EsqueletoDeBloco className="h-[12.5rem] rounded-2xl" />
        <EsqueletoDeBloco className="mt-4 mb-1 h-6 w-40 rounded-lg" />
        <EsqueletoDeBloco className="h-[4.5rem]" />
      </div>
    </Pagina>
  )
}
