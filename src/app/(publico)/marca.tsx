import Link from 'next/link'

/** O logotipo nas páginas públicas (DESIGN.md, `.marca`), com link para a página de venda. */
export function Marca() {
  return (
    <Link href="/" prefetch={false} className="marca" aria-label="PJ Closer">
      <b>PJ</b>Closer
    </Link>
  )
}
