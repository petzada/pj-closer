'use client'
// Cartão "Contratar mais um vendedor" no Início (seção 16; prancha 11 de docs/telas/vendedores).
// Vem no fim da tela, em pedra e sem ouro, para não disputar com "Responder agora". Quem decide se
// aparece é o servidor (chave de lançamento ligada, conta que pode comprar, primeira empresa
// interessada). "Agora não" tira o cartão por 30 dias (cookie) e deixa uma linha dizendo onde
// achar depois; a linha some na próxima visita.
import { useState } from 'react'
import Link from 'next/link'
import { UsersRoundIcon } from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import { cardVariants } from '@/components/ui/card'
import { COOKIE_DA_OFERTA, DIAS_SEM_A_OFERTA, ROTA_DE_CONTRATAR_VENDEDOR } from './oferta'

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: centavos % 100 === 0 ? 0 : 2,
  })
}

export function OfertaDeVendedor({ precoCentavos }: { precoCentavos: number }) {
  const [dispensada, setDispensada] = useState(false)

  function agoraNao() {
    document.cookie = `${COOKIE_DA_OFERTA}=1; path=/; max-age=${DIAS_SEM_A_OFERTA * 24 * 60 * 60}; samesite=lax`
    setDispensada(true)
  }

  if (dispensada) {
    return (
      <p role="status" className={cardVariants({ variante: 'plano', espaco: 'compacto' })}>
        Tudo bem. Quando quiser outro vendedor, toque no nome dele lá em cima ou vá em Conta.
      </p>
    )
  }

  return (
    <section
      aria-labelledby="oferta-de-vendedor"
      data-slot="oferta-de-vendedor"
      className={cardVariants({ variante: 'plano', className: 'flex flex-col gap-3' })}
    >
      <span className="bg-card flex size-10 items-center justify-center rounded-full">
        <UsersRoundIcon aria-hidden="true" className="size-5" />
      </span>
      <div>
        <h2 id="oferta-de-vendedor">Contratar mais um vendedor</h2>
        <p className="text-muted-foreground mt-1.5">
          Vende outro serviço? Um segundo vendedor aborda por outro WhatsApp, com outra oferta e
          campanhas só dele.
        </p>
        <p className="mt-2 font-bold">{reais(precoCentavos)} por mês</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link href={ROTA_DE_CONTRATAR_VENDEDOR} className={buttonVariants({ variant: 'branco' })}>
          Ver como funciona
        </Link>
        <Button variant="link" onClick={agoraNao}>
          Agora não
        </Button>
      </div>
    </section>
  )
}
