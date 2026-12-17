import { cn } from '@/lib/utils'

/**
 * O símbolo do PJ Closer. Sozinho serve de marca pequena (ícone, estado vazio).
 * TODO(M0.5): forma neutra provisória até a identidade visual existir.
 */
export function Simbolo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-8 shrink-0', className)}>
      <rect x="2" y="2" width="28" height="28" rx="8" fill="currentColor" opacity="0.9" />
    </svg>
  )
}

/** Marca completa: símbolo e o nome. `tom="claro"` para usar sobre fundo escuro (petróleo). */
export function Logo({
  tom = 'escuro',
  className,
}: {
  tom?: 'escuro' | 'claro'
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 text-2xl leading-none font-bold tracking-tight [&_svg]:size-[1.3em]',
        tom === 'claro' ? 'text-white' : 'text-foreground',
        className,
      )}
    >
      <Simbolo />
      PJ Closer
    </span>
  )
}
