import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeftIcon } from 'lucide-react'

const CLASSES_DO_VOLTAR =
  'text-muted-foreground hover:text-foreground active:text-foreground focus-visible:ring-ring mb-1 -ml-1 inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-md px-1 text-base font-medium outline-none focus-visible:ring-2'

/**
 * Cabeçalho de detalhe das buscas: o voltar de 44 px em cima e o título da tela embaixo, igual ao
 * `CabecalhoDePagina` com `voltar`. Existe porque em Buscar o voltar troca o estado da tela (não
 * há outro endereço) e porque o título recebe o foco quando a tela muda (`tabIndex={-1}`).
 *
 *   <CabecalhoComVoltar titulo="Barbearia em Campinas" rotulo="Nova busca" aoVoltar={...} />
 *   <CabecalhoComVoltar titulo="..." rotulo="Voltar às buscas" href="/empresas-novas" />
 */
export function CabecalhoComVoltar({
  titulo,
  rotulo,
  href,
  aoVoltar,
}: {
  titulo: ReactNode
  rotulo: string
  href?: string
  aoVoltar?: () => void
}) {
  const miolo = (
    <>
      <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
      {rotulo}
    </>
  )
  return (
    <header className="mb-4 min-w-0">
      {href ? (
        <Link href={href} className={CLASSES_DO_VOLTAR}>
          {miolo}
        </Link>
      ) : (
        <button type="button" onClick={aoVoltar} className={CLASSES_DO_VOLTAR}>
          {miolo}
        </button>
      )}
      <h1 tabIndex={-1} className="wrap-anywhere outline-none">
        {titulo}
      </h1>
    </header>
  )
}
