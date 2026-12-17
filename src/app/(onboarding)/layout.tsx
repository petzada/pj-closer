// Onboarding: o começo em conversa com a assistente (`comecar/conversa.tsx`) e o novo aceite dos termos.
// Fora da casca: só a guarda de sessão. Cada tela traz a sua moldura.
import type { ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { exigirConta } from '@/lib/sessao'

export const dynamic = 'force-dynamic'

export default async function LayoutDoOnboarding({ children }: { children: ReactNode }) {
  await exigirConta()
  return (
    <>
      {children}
      <Toaster />
    </>
  )
}
