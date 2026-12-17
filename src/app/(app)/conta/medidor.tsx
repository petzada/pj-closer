// O medidor "O que seu vendedor sabe" (tema 5, item 4 das melhorias do feedback): quantos itens o
// vendedor já sabe e o próximo a completar, com o atalho. Aparece na Conta e, enquanto falta algo,
// no fim do Início. Não trava nada: é um convite, por isso o botão é de pedra.
import Link from 'next/link'

import { BarraDeProgresso } from '@/components/base/pecas'
import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import type { MedidorDoVendedor } from '@shared/agente/ensino'
import { atalhoDoMedidor, caminhoDoEnsino, type CampoDoEnsino } from './ensino-regras'

export function MedidorDoQueOVendedorSabe({
  medidor,
  vendedor,
  varios = false,
  compacto = false,
  aoEnsinar,
}: {
  medidor: MedidorDoVendedor
  vendedor: { id: string; nome: string }
  /** A conta tem mais de um vendedor: o bloco diz de quem é o ensino. */
  varios?: boolean
  /** No Início: só o que falta e o atalho, sem a frase de apoio nem "Ver tudo". */
  compacto?: boolean
  /** Na Conta: abre a folha do ensino no lugar (com o campo em foco, ou sem foco em "Ver tudo"). */
  aoEnsinar?: (campo: CampoDoEnsino | null) => void
}) {
  const atalho = atalhoDoMedidor(medidor, vendedor.id)
  const completo = atalho === null
  const naFolha = aoEnsinar && atalho?.campo

  return (
    <section
      aria-labelledby="titulo-do-medidor"
      data-slot="medidor-do-vendedor"
      className={cardVariants({ className: 'grid gap-3' })}
    >
      <div className="flex items-baseline gap-3">
        <h2 id="titulo-do-medidor" className="min-w-0 flex-1">
          O que seu vendedor sabe
        </h2>
        <p className="shrink-0 text-lg font-extrabold">
          {medidor.preenchidos} de {medidor.total}
        </p>
      </div>
      <BarraDeProgresso
        valor={medidor.preenchidos}
        maximo={medidor.total}
        rotulo="Itens que o seu vendedor já sabe"
      />
      <p className="text-muted-foreground wrap-anywhere">
        {varios ? (
          <>
            Isto vale para <strong className="text-foreground">{vendedor.nome}</strong>.{' '}
          </>
        ) : null}
        {completo ? (
          'Seu vendedor sabe tudo o que dá para ensinar por aqui.'
        ) : (
          <>
            {compacto || varios
              ? null
              : 'Quanto mais ele sabe, menos conversa ele passa para você sem responder. '}
            Falta: <strong className="text-foreground">{atalho.item}</strong>.
          </>
        )}
      </p>
      {atalho ? (
        naFolha ? (
          <Button
            variant="secondary"
            aria-haspopup="dialog"
            onClick={() => aoEnsinar(atalho.campo)}
          >
            {atalho.rotulo}
          </Button>
        ) : (
          <Link href={atalho.href} className={buttonVariants({ variant: 'secondary' })}>
            {atalho.rotulo}
          </Link>
        )
      ) : null}
      {compacto ? null : aoEnsinar ? (
        <Button
          variant="link"
          className="justify-self-center"
          aria-haspopup="dialog"
          onClick={() => aoEnsinar(null)}
        >
          {completo ? 'Rever o que ele sabe' : 'Ver tudo o que ele sabe'}
        </Button>
      ) : (
        <Link
          href={caminhoDoEnsino(vendedor.id)}
          className={buttonVariants({ variant: 'link', className: 'justify-self-center' })}
        >
          {completo ? 'Rever o que ele sabe' : 'Ver tudo o que ele sabe'}
        </Link>
      )}
    </section>
  )
}
