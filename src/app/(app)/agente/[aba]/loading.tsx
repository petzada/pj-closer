import { EsqueletoDeBloco } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'

export default function CarregandoAgente() {
  return (
    <Pagina largura="estreita">
      <div role="status" aria-label="Carregando o agente" className="grid gap-4">
        <EsqueletoDeBloco className="h-8 w-56 rounded-md" />
        <EsqueletoDeBloco className="h-11 w-full rounded-full" />
        <EsqueletoDeBloco className="h-[12rem]" />
        <EsqueletoDeBloco className="h-12 w-32 rounded-full" />
      </div>
    </Pagina>
  )
}
