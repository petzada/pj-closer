'use client'

import { Toaster as Sonner, type ToasterProps } from 'sonner'

/**
 * Onde os avisos rápidos aparecem. Está montado nos layouts das áreas internas (área logada,
 * onboarding, assinatura, painel e textos legais), não na página pública nem no login: nas telas,
 * chame só
 * `avisar.sucesso(...)` / `avisar.erro(...)` de `components/base/aviso`.
 */
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="light"
      position="top-center"
      duration={5000}
      closeButton
      containerAriaLabel="Avisos"
      toastOptions={{
        classNames: {
          toast:
            'font-sans! text-base! rounded-xl! border-input! bg-card! text-foreground! shadow-none! gap-3! p-4!',
          title: 'font-semibold! text-base!',
          description: 'text-muted-foreground! text-base!',
          success: '[&_[data-icon]]:text-sucesso',
          error: '[&_[data-icon]]:text-perigo',
          warning: '[&_[data-icon]]:text-atencao',
          info: '[&_[data-icon]]:text-foreground',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
