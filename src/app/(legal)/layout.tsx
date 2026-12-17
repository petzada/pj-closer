// Termos, privacidade e aviso de risco: páginas públicas (sem login), fora da casca da área logada.
// Casca mínima, sem desenho próprio: a página pública do PJ Closer vem do E10 (mockup na M0.5).
import type { ReactNode } from 'react'
import Link from 'next/link'

import { Toaster } from '@/components/ui/sonner'
import { CONTATO_DE_PRIVACIDADE } from '@/content/legal/empresa'

export default function LayoutLegal({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b px-6 py-4">
        <Link href="/" prefetch={false} className="font-semibold">
          PJ Closer
        </Link>
      </header>
      <div id="conteudo" className="flex-1">
        {children}
      </div>
      <footer className="text-muted-foreground border-t px-6 py-4 text-sm">
        <a href={`mailto:${CONTATO_DE_PRIVACIDADE}`}>{CONTATO_DE_PRIVACIDADE}</a>
      </footer>
      <Toaster />
    </div>
  )
}
