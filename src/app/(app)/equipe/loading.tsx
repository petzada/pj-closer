import { EsqueletoDeLista } from '@/components/base/estados'
import { CabecalhoDePagina, Pagina } from '@/components/base/pagina'

// `equipe.html`, quadro 06: a lista em esqueleto enquanto a equipe chega.
export default function CarregandoEquipe() {
  return (
    <Pagina largura="estreita">
      <CabecalhoDePagina titulo="Equipe" />
      <EsqueletoDeLista linhas={3} />
    </Pagina>
  )
}
