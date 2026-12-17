import Link from 'next/link'

import { FaixaDeAviso as Peca } from '@/components/base/faixa-de-aviso'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { FaixaDeAviso } from '@/app/api/assinatura/_lib/visao'
import { LinkDaConta } from './link-da-conta'

/**
 * Faixa da assinatura no topo da área logada. Só desenha; quem decide se ela aparece é
 * `faixaDaAssinatura` (visao.ts).
 *
 * - O pagamento não passou ou a assinatura venceu: faixa amarela colada embaixo do cabeçalho, com
 *   o que aconteceu e a saída em botão.
 * - Período de teste em curso (`tom: 'info'`): não é um problema, então não pesa em toda tela. Sai
 *   numa linha discreta em pedra, só com até quando vale e um link para assinar (sem botão).
 */
export function Faixa({ faixa, className }: { faixa: FaixaDeAviso; className?: string }) {
  if (faixa.tom === 'info') {
    // "Teste até 12 de dezembro." cabe numa linha de 360 px, ao lado do link.
    const curto = faixa.titulo.replace(/^Você está no período de teste/, 'Teste')
    return (
      <p
        role="status"
        data-slot="faixa-da-assinatura"
        data-tom={faixa.tom}
        className={cn(
          'bg-pedra flex min-h-11 flex-wrap items-center justify-between gap-x-3 px-4.5 text-base sm:justify-start sm:px-6 lg:px-10',
          className,
        )}
      >
        <span className="py-1.5">{curto}.</span>
        <Link href={faixa.acao.href} className={buttonVariants({ variant: 'link' })}>
          {faixa.acao.rotulo}
        </Link>
      </p>
    )
  }

  const LinkDaAcao = faixa.acao.href.startsWith('/conta#') ? LinkDaConta : Link
  return (
    <Peca
      data-slot="faixa-da-assinatura"
      data-tom={faixa.tom}
      titulo={`${faixa.titulo}.`}
      className={className}
      acao={
        <LinkDaAcao href={faixa.acao.href} className={buttonVariants({ size: 'sm' })}>
          {faixa.acao.rotulo}
        </LinkDaAcao>
      }
    >
      {faixa.texto}
    </Peca>
  )
}
