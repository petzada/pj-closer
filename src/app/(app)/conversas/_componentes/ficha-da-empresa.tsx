// A ficha da empresa (melhorias do feedback, tema 8) na folha de detalhes da conversa, e a lista do
// que a empresa contou (tema 5) na folha do resumo. Só exibem o que recebem.
import { ExternalLinkIcon } from 'lucide-react'

import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { notaDaFicha, siteParaLer } from '../formato'
import type { FichaDaEmpresa } from '../tipos'

const EM_OUTRA_ABA = { target: '_blank', rel: 'noopener noreferrer' } as const

/**
 * "Sobre a empresa": tipo de empresa, nota e avaliações, site e o botão do Google Maps. Mostra só
 * o que existe (empresa de planilha ou recém-aberta costuma ter só o tipo); quem usa não monta a
 * seção quando a ficha é `null`.
 */
export function SobreAEmpresa({ ficha }: { ficha: FichaDaEmpresa }) {
  const nota = notaDaFicha(ficha)
  return (
    <section aria-label="Sobre a empresa" className="grid min-w-0 gap-1">
      <p className="font-semibold">Sobre a empresa</p>
      {ficha.ramo ? <p className="text-muted-foreground wrap-anywhere">{ficha.ramo}</p> : null}
      {nota ? <p className="text-muted-foreground">{nota}</p> : null}
      {ficha.siteUrl ? (
        <a
          href={ficha.siteUrl}
          {...EM_OUTRA_ABA}
          className="inline-flex min-h-11 w-fit max-w-full items-center gap-1.5 font-semibold underline underline-offset-4"
        >
          <span className="truncate">{siteParaLer(ficha.siteUrl)}</span>
          <ExternalLinkIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">(site da empresa, abre em outra aba)</span>
        </a>
      ) : null}
      {ficha.mapsUrl ? (
        <a
          href={ficha.mapsUrl}
          {...EM_OUTRA_ABA}
          className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'mt-1 w-fit')}
        >
          Ver no Google Maps
          <ExternalLinkIcon aria-hidden="true" />
          <span className="sr-only">(abre em outra aba)</span>
        </a>
      ) : null}
    </section>
  )
}

/** "O que a empresa contou": os fatos que ela disse na conversa, em lista curta. */
export function OQueAEmpresaContou({ fatos }: { fatos: string[] }) {
  if (fatos.length === 0) return null
  return (
    <section aria-label="O que a empresa contou" className="min-w-0">
      <p className="font-semibold">O que a empresa contou</p>
      <ul className="text-muted-foreground mt-1 grid list-disc gap-1 pl-5">
        {fatos.map((fato) => (
          <li key={fato} className="wrap-anywhere">
            {fato}
          </li>
        ))}
      </ul>
    </section>
  )
}
