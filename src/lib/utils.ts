import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Junta classes do Tailwind resolvendo conflitos. É o `cn` que os componentes do shadcn esperam. */
export function cn(...classes: ClassValue[]) {
  return twMerge(clsx(classes))
}
