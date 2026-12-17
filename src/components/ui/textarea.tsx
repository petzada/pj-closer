import * as React from 'react'

import { cn } from '@/lib/utils'
import { CLASSES_DO_CAMPO } from '@/components/ui/input'

function Textarea({ className, rows = 4, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(CLASSES_DO_CAMPO, 'min-h-24 py-3 leading-normal', className)}
      {...props}
    />
  )
}

export { Textarea }
