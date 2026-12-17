'use client'

// A faixa do vendedor com problema (prancha 07): vencido, cobrança recusada, desconectado, pausado,
// suspenso. Sempre com a palavra do estado em negrito no começo, nunca só a cor, e com a saída.
// Quem decide o que ela diz é `faixaDoVendedor` (`src/lib/vendedores.ts`); aqui é só o desenho e as
// duas saídas que são ação (retomar os envios e desfazer a remoção).
import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'

import { mensagemDoErro, pedir } from '@/app/(app)/numero/pedir'
import { avisar } from '@/components/base/aviso'
import { FaixaDeAviso } from '@/components/base/faixa-de-aviso'
import { Button, buttonVariants } from '@/components/ui/button'
import { faixaDoVendedor, type SaidaDaFaixa, type VendedorNaTela } from '@/lib/vendedores'

function Saida({ saida, vendedor }: { saida: SaidaDaFaixa; vendedor: VendedorNaTela }) {
  const roteador = useRouter()
  const [pedindo, setPedindo] = useState(false)

  if (saida.tipo === 'link') {
    return (
      <Link href={saida.href} className={buttonVariants({ size: 'sm' })}>
        {saida.rotulo}
      </Link>
    )
  }
  if (saida.tipo === 'suporte') {
    return (
      <a href="#suporte" className={buttonVariants({ size: 'sm' })}>
        {saida.rotulo}
      </a>
    )
  }

  async function agir() {
    setPedindo(true)
    try {
      if (saida.tipo === 'retomar') {
        await pedir(`/api/vendedores/${vendedor.id}/numero/envios`, 'POST', { acao: 'retomar' })
        avisar.sucesso('Envios retomados.')
      } else {
        await pedir(
          `/api/adicionais/${vendedor.cobranca?.adicionalId}/desfazer-cancelamento`,
          'POST',
        )
        avisar.sucesso('Remoção desfeita.', `${vendedor.nome} continua com você.`)
      }
      roteador.refresh()
    } catch (falha) {
      avisar.erro(mensagemDoErro(falha))
    } finally {
      setPedindo(false)
    }
  }

  return (
    <Button size="sm" disabled={pedindo} aria-busy={pedindo || undefined} onClick={agir}>
      {saida.rotulo}
    </Button>
  )
}

export function FaixaDoVendedor({
  vendedor,
  colada = true,
  className,
}: {
  vendedor: VendedorNaTela
  colada?: boolean
  className?: string
}) {
  const faixa = faixaDoVendedor(vendedor)
  if (!faixa) return null
  return (
    <FaixaDeAviso
      data-slot="faixa-do-vendedor"
      data-tom={faixa.problema}
      titulo={faixa.titulo}
      colada={colada}
      className={className}
      acao={faixa.saida ? <Saida saida={faixa.saida} vendedor={vendedor} /> : undefined}
    >
      {faixa.texto}
    </FaixaDeAviso>
  )
}

/**
 * A faixa do vendedor atual na casca: só no Início (as outras telas do dia a dia são da V6b e a
 * página do vendedor mostra a dela) e só do vendedor adicional, que é quem tem estado próprio de
 * cobrança; o número do principal já aparece no Início.
 */
export function FaixaDoVendedorAtual({ vendedor }: { vendedor: VendedorNaTela }) {
  const caminho = usePathname()
  if (caminho !== '/inicio' || vendedor.papel !== 'adicional') return null
  // Número caído, bloqueado ou ainda por conectar: o próprio Início já abre com esse aviso.
  const problema = faixaDoVendedor(vendedor)?.problema
  if (problema === 'sem_numero' || problema === 'desconectado' || problema === 'bloqueado')
    return null
  return <FaixaDoVendedor vendedor={vendedor} />
}
