import { cn } from '@/lib/utils'

// A marca do PJ Closer (DESIGN.md, "Logotipo"): "PJ" numa pílula violeta e "Closer" em Plus
// Jakarta Sans 800. Logotipo de texto, sem imagem versionada. O violeta (`--cor-marca`) é só da
// marca: nunca vai em botão.
const VIOLETA_DA_MARCA = '#6647f0'

/**
 * O símbolo do PJ Closer: o "PJ" da marca num círculo violeta. Sozinho serve de marca pequena
 * (ícone, estado vazio).
 */
export function Simbolo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-8 shrink-0', className)}>
      <rect width="32" height="32" rx="16" fill={VIOLETA_DA_MARCA} />
      <text
        x="16"
        y="21"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="14"
        fontWeight="800"
        letterSpacing="-0.3"
      >
        PJ
      </text>
    </svg>
  )
}

/** Marca completa: a pílula "PJ" e o nome. `tom="claro"` para usar sobre fundo escuro. */
export function Logo({
  tom = 'escuro',
  className,
}: {
  tom?: 'escuro' | 'claro'
  className?: string
}) {
  return (
    <span
      role="img"
      aria-label="PJ Closer"
      className={cn(
        'inline-flex items-center gap-[0.33em] text-2xl leading-none font-extrabold tracking-[-0.04em]',
        tom === 'claro' ? 'text-white' : 'text-foreground',
        className,
      )}
    >
      <b
        aria-hidden="true"
        className="rounded-full px-[0.57em] py-[0.29em] text-[0.78em] font-extrabold tracking-[-0.02em] text-white"
        style={{ backgroundColor: VIOLETA_DA_MARCA }}
      >
        PJ
      </b>
      <span aria-hidden="true">Closer</span>
    </span>
  )
}
