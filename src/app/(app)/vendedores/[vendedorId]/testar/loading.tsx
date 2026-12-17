import { EsqueletoDeBloco } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'

// O esqueleto tem o tamanho do preparo: a volta, o título, a frase, um campo e o botão.
export default function CarregandoOTeste() {
  return (
    <Pagina largura="estreita">
      <div role="status" aria-label="Carregando" className="grid gap-3">
        <EsqueletoDeBloco className="h-5 w-24 rounded-md" />
        <EsqueletoDeBloco className="h-8 w-3/4 rounded-md" />
        <EsqueletoDeBloco className="h-20 rounded-lg" />
        <EsqueletoDeBloco className="mt-2 h-13 rounded-lg" />
        <EsqueletoDeBloco className="mt-4 h-12 rounded-full" />
      </div>
    </Pagina>
  )
}
