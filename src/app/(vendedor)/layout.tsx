// Telas cheias do vendedor adicional, fora da casca (decisões, seção 16): contratar e criar o
// vendedor. Têm campo de cartão, QR code e estados que duram minutos, então não cabem numa folha.
// Cada página chama a própria guarda de sessão (o layout não protege rotas nem ações).
import type { ReactNode } from 'react'

import { Toaster } from '@/components/ui/sonner'

export const dynamic = 'force-dynamic'

export default function LayoutDasTelasDoVendedor({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  )
}
