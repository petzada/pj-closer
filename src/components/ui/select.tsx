import * as React from 'react'
import { ChevronDownIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import { CLASSES_DO_CAMPO } from '@/components/ui/input'

/**
 * Lista de escolha nativa (<select>), com a cara dos outros campos. No celular abre o seletor do
 * próprio aparelho, que todo mundo já conhece. Uso: <Select><option value="a">A</option></Select>.
 */
function Select({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <span data-slot="select" className="relative block w-full">
      <select
        className={cn(CLASSES_DO_CAMPO, 'h-13 appearance-none py-2 pr-11', className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="text-muted-foreground pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2"
      />
    </span>
  )
}

export { Select }
