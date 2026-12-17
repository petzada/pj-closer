// Páginas públicas do PJ Closer (venda; remoção e segurança no E10.2 e no E10.3): sem login, fora
// da casca da área logada, com os tokens e as peças do DESIGN.md (`publico.css`).
import type { ReactNode } from 'react'
import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google'

import './publico.css'

// As três fontes do DESIGN.md: Plus Jakarta Sans em título, número e botão; Inter no texto;
// JetBrains Mono em rótulo e selo. As três são variáveis: um arquivo por fonte.
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--fonte-jakarta',
  display: 'swap',
})
const inter = Inter({ subsets: ['latin'], variable: '--fonte-inter', display: 'swap' })
const jetbrains = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--fonte-jetbrains',
  display: 'swap',
})

export default function LayoutPublico({ children }: { children: ReactNode }) {
  return (
    <div className={`publico ${jakarta.variable} ${inter.variable} ${jetbrains.variable}`}>
      {children}
    </div>
  )
}
