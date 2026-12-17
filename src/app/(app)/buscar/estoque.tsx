// Aviso da busca travada pelo estoque de leads. Só aparece com a trava: enquanto a busca está
// liberada, a tela não mostra contador nem aviso, para não parecer que a plataforma limita à toa.
import Link from 'next/link'
import {
  complementoDoEstoqueCheio,
  empresasNoEstoque,
  mensagemDeEstoqueCheio,
  TITULO_DO_ESTOQUE_CHEIO,
  type SituacaoDoEstoque,
} from '@shared/cotas/estoque'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function AvisoDoEstoque({ estoque }: { estoque: SituacaoDoEstoque }) {
  if (!estoque.travada) return null
  const texto = mensagemDeEstoqueCheio(estoque)
  const destaque = empresasNoEstoque(estoque.total)
  const inicio = texto.indexOf(destaque)
  return (
    <AvisoFixo
      tom="info"
      titulo={TITULO_DO_ESTOQUE_CHEIO}
      acao={
        <>
          {estoque.emBuscas > 0 ? (
            <a href="#buscas-anteriores" className={cn(buttonVariants({ variant: 'outline' }))}>
              Ver buscas anteriores
            </a>
          ) : null}
          <Link href="/campanhas" className={cn(buttonVariants({ variant: 'outline' }))}>
            Ver campanhas
          </Link>
        </>
      }
    >
      <p>
        {texto.slice(0, inicio)}
        <span className="font-semibold">{destaque}</span>
        {texto.slice(inicio + destaque.length)}
      </p>
      <p className="mt-1">{complementoDoEstoqueCheio(estoque)}</p>
    </AvisoFixo>
  )
}
