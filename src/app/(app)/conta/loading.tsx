import { EsqueletoDeBloco } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'

// O esqueleto tem o tamanho do que vai chegar: quem é a pessoa, as três linhas, o medidor "O que
// seu vendedor sabe", a linha das perguntas e os vendedores.
export default function CarregandoConta() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo="Conta" />
      <div role="status" aria-label="Carregando">
        <div className="flex items-center gap-3 pb-3.5">
          <EsqueletoDeBloco className="size-14 rounded-full" />
          <div className="grid flex-1 gap-2">
            <EsqueletoDeBloco className="h-5 w-40 rounded-md" />
            <EsqueletoDeBloco className="h-4 w-52 rounded-md" />
          </div>
        </div>
        <div className="grid gap-2 py-1.5">
          {Array.from({ length: 3 }, (_, i) => (
            <EsqueletoDeBloco key={i} className="h-11 rounded-lg" />
          ))}
        </div>
        <EsqueletoDeBloco className="mt-4 h-44" />
        <EsqueletoDeBloco className="mt-2 h-11 rounded-lg" />
        <EsqueletoDeBloco className="mt-5 h-28" />
      </div>
    </Pagina>
  )
}
