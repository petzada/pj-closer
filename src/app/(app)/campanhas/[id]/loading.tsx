import { EsqueletoDeBloco } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'

/** Esqueleto no formato do bloco da campanha, da primeira mensagem e das empresas. */
export default function CarregandoCampanha() {
  return (
    <Pagina largura="estreita">
      <div role="status" aria-label="Carregando" className="grid gap-3">
        <EsqueletoDeBloco className="h-7 w-32 rounded-lg" />
        <EsqueletoDeBloco className="h-[20rem] rounded-2xl" />
        <EsqueletoDeBloco className="mt-4 h-6 w-44 rounded-lg" />
        <EsqueletoDeBloco className="h-28 rounded-[1.25rem] rounded-tl-md" />
        <EsqueletoDeBloco className="mt-4 h-6 w-28 rounded-lg" />
        <EsqueletoDeBloco className="h-[4.5rem]" />
        <EsqueletoDeBloco className="h-[4.5rem]" />
      </div>
    </Pagina>
  )
}
