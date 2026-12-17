import { cn } from '@/lib/utils'

const LINK_LEGAL =
  'text-foreground focus-visible:ring-ring rounded-sm font-semibold underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2'

/**
 * O aceite passivo junto do botão de pagar (#392): sem caixa a mais. Ao pagar, a porta manda
 * `aceitouOsTermos: true` e o servidor grava os aceites que faltam, na versão em vigor. Os links
 * abrem em nova aba para não perder o que já foi preenchido.
 */
export function AceiteAoPagar({
  inicio = 'Ao pagar, você aceita',
  className,
}: {
  /** O começo da frase (no cartão, a autorização da cobrança vem junto). */
  inicio?: string
  /** Nas telas de entrada, a nota pequena (`.note2`) no lugar do texto de apoio. */
  className?: string
}) {
  const link = (href: string, texto: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK_LEGAL}>
      {texto}
      <span className="sr-only"> (abre em nova aba)</span>
    </a>
  )
  return (
    <p className={cn('text-muted-foreground text-center', className)} data-testid="aceite-ao-pagar">
      {inicio} os {link('/termos', 'Termos de Uso')}, a{' '}
      {link('/privacidade', 'Política de Privacidade')} e o{' '}
      {link('/aviso-de-risco', 'aviso de risco')}.
    </p>
  )
}
