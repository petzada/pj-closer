import { EsqueletoDeBloco } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'

export default function CarregandoNumero() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina
        titulo="Seu número"
        descricao={<span className="bg-pedra block h-6 w-56 animate-pulse rounded-md" />}
      />
      {/* Os tamanhos do bloco dos envios, do cartão das duas linhas e do link de trocar. */}
      <div role="status" aria-label="Carregando" className="grid gap-4">
        <EsqueletoDeBloco className="h-[13.5rem] rounded-2xl" />
        <EsqueletoDeBloco className="h-[8.5rem]" />
        <EsqueletoDeBloco className="h-6 w-40 rounded-md" />
      </div>
    </Pagina>
  )
}
