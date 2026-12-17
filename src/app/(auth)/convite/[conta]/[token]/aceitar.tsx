'use client'

// O botão "Aceitar convite" (`equipe.html`, quadro 04). Só ele aceita: abrir o link não muda nada.
// Aceito, o responsável segue para as boas-vindas e o gestor vai direto ao início (decisão do
// fundador). Recusado (o convite mudou enquanto a tela estava aberta), a página recarrega e mostra
// o quadro certo.
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { Button } from '@/components/ui/button'
import { mensagemDoErro, pedir, ErroDoPedido } from '@/app/(app)/numero/pedir'
import type { PapelNaConta } from '@shared/contratos/usuarios-da-conta'

export function AceitarConvite({
  conta,
  token,
  destinos,
}: {
  conta: string
  token: string
  destinos: Record<PapelNaConta, string>
}) {
  const router = useRouter()
  const [aceitando, setAceitando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function aceitar() {
    setAceitando(true)
    setErro(null)
    try {
      const { papel } = await pedir<{ papel: PapelNaConta | null }>(
        '/api/equipe/convite/aceitar',
        'POST',
        { conta, token },
      )
      router.replace(destinos[papel ?? 'responsavel'])
    } catch (falha) {
      if (falha instanceof ErroDoPedido && falha.status === 409) {
        router.refresh()
        return
      }
      setErro(mensagemDoErro(falha))
      setAceitando(false)
    }
  }

  return (
    <div className="grid gap-2">
      <Button type="button" onClick={aceitar} carregando={aceitando && 'Aceitando…'}>
        Aceitar convite
      </Button>
      {erro ? (
        <p role="alert" className="text-perigo text-base">
          {erro}
        </p>
      ) : null}
    </div>
  )
}
