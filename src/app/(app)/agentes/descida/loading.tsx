import { EsqueletoDeBloco } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'

// Quadro 07: o título e a lista dos agentes ainda carregando.
export default function CarregandoADescida() {
  return (
    <Pagina largura="estreita">
      <h1>Quais agentes ficam?</h1>
      <div role="status" aria-label="Carregando os agentes" className="mt-4 grid gap-3">
        <EsqueletoDeBloco className="h-16 rounded-lg" />
        <EsqueletoDeBloco className="h-16 rounded-lg" />
        <EsqueletoDeBloco className="h-16 rounded-lg" />
        <EsqueletoDeBloco className="h-5 w-2/5 rounded-md" />
      </div>
    </Pagina>
  )
}
