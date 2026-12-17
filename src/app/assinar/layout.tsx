// Página de assinatura: acrescenta os avisos rápidos, que não ficam mais no layout raiz. O envio dos
// erros do navegador ao Sentry fica no layout raiz (`ObservadorDeErros`).
import type { ReactNode } from 'react'

import { Toaster } from '@/components/ui/sonner'

export default function LayoutDaAssinatura({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  )
}
