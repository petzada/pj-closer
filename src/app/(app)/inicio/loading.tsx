import { Pagina } from '@/components/base/pagina'
import { Skeleton } from '@/components/ui/skeleton'
import { EsqueletoDoInicio } from './esqueleto'

export default function CarregandoOInicio() {
  return (
    <Pagina largura="estreita">
      {/* O lugar do título ("Olá, ..."), com a mesma altura e a mesma margem do cabeçalho. */}
      <Skeleton className="mb-4 h-[30px] w-44 lg:mb-6" />
      <EsqueletoDoInicio />
    </Pagina>
  )
}
