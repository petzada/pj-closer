import { EsqueletoDeBloco } from '@/components/base/estados'

/**
 * Esqueleto do miolo do Início, com os tamanhos dos blocos que vão chegar (bloco de destaque, bloco
 * escuro dos números e a linha do número), para nada pular quando o dado chega.
 */
export function EsqueletoDoInicio() {
  return (
    <div role="status" aria-label="Carregando" className="flex flex-col gap-4">
      <EsqueletoDeBloco className="h-[238px] rounded-2xl" />
      <EsqueletoDeBloco className="h-[260px] rounded-2xl sm:h-[180px]" />
      <EsqueletoDeBloco className="h-[84px]" />
    </div>
  )
}
