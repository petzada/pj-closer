import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { Plus_Jakarta_Sans } from 'next/font/google'

import { ObservadorDeErros } from '@/components/base/observador-de-erros'
import './globals.css'

// Uma fonte só, em título, número, texto e botão (DESIGN.md): a hierarquia vem do tamanho e do
// peso. É uma fonte variável, então os pesos de 400 a 800 vêm no mesmo arquivo.
const fonte = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--fonte-texto',
  display: 'swap',
})

export const metadata: Metadata = {
  title: { default: 'PJ Closer', template: '%s | PJ Closer' },
  description: 'Um vendedor que prospecta por você no WhatsApp.',
  robots: { index: false, follow: false },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Sem isto o iPhone devolve zero em `env(safe-area-inset-*)`, e a barra de baixo, as folhas e os
  // rodapés fixos ficam por cima da barra de gestos. As laterais (celular deitado) são devolvidas
  // pelo `body`, em `globals.css`.
  viewportFit: 'cover',
  themeColor: '#fefefe',
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className={fonte.variable}>
      <body>
        {/* Os avisos rápidos (`Toaster`) ficam nos layouts das áreas que os usam, fora da página
            pública: lá eles só pesariam no carregamento. */}
        {children}
        <ObservadorDeErros />
      </body>
    </html>
  )
}
