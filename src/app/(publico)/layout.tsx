// Páginas públicas do PJ Closer (venda; remoção e segurança no E10.2 e no E10.3): sem login, fora
// da casca da área logada, com os tokens e as peças do DESIGN.md (`publico.css`).
import type { ReactNode } from 'react'
import { Inter, JetBrains_Mono } from 'next/font/google'

import './publico.css'

// As fontes do DESIGN.md: a Plus Jakarta Sans (título, número e botão) já vem do layout da raiz
// (`--fonte-texto`); aqui entram a Inter, do texto, e a JetBrains Mono, de rótulo e selo.
const inter = Inter({ subsets: ['latin'], variable: '--fonte-inter', display: 'swap' })
const jetbrains = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--fonte-jetbrains',
  display: 'swap',
})

export default function LayoutPublico({ children }: { children: ReactNode }) {
  return <div className={`publico ${inter.variable} ${jetbrains.variable}`}>{children}</div>
}
