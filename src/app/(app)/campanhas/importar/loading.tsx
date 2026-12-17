import { EsqueletoDeBloco } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'

/** Esqueleto no formato do primeiro passo: voltar, título, a área do arquivo e a lista de dicas. */
export default function CarregandoImportar() {
  return (
    <Pagina largura="estreita">
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-6 w-28 rounded-lg" />
        <EsqueletoDeBloco className="h-9 w-60 rounded-lg" />
        <EsqueletoDeBloco className="h-[11.5rem]" />
        <EsqueletoDeBloco className="h-[4.5rem]" />
      </div>
    </Pagina>
  )
}
