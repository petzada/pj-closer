import * as React from 'react'
import { Input as InputPrimitive } from '@base-ui/react/input'

import { cn } from '@/lib/utils'

// Campo de 52 px com contorno de 1,5 px e canto de 16 px. No foco, o contorno vira petróleo e ganha
// um halo de ouro; com erro, o contorno fica vermelho (a mensagem vai embaixo do campo).
// Texto de 16 px ou mais: abaixo disso o iPhone dá zoom sozinho ao focar o campo.
const CLASSES_DO_CAMPO =
  'border-input bg-card placeholder:text-muted-foreground/80 focus-visible:border-petroleo focus-visible:ring-ouro/55 aria-invalid:border-destructive w-full min-w-0 rounded-lg border-[1.5px] px-4 text-base transition-colors outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-60'

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(CLASSES_DO_CAMPO, 'h-13 py-2', className)}
      {...props}
    />
  )
}

export { Input, CLASSES_DO_CAMPO }
