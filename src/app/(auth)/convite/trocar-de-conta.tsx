'use client'

// "Entre com outra conta Google" (`equipe.html`, quadros 04 e 12): sai do login atual e abre o
// Google de novo, voltando ao link do convite.
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { clienteDeLogin } from '@/lib/login-cliente'

export function TrocarDeConta({
  destino,
  comoLink = false,
  children = 'Entrar com outra conta Google',
}: {
  /** O link do convite, para onde o Google devolve a pessoa. */
  destino: string
  comoLink?: boolean
  children?: string
}) {
  const [abrindo, setAbrindo] = useState(false)
  const [erro, setErro] = useState(false)

  async function trocar() {
    setAbrindo(true)
    setErro(false)
    try {
      await clienteDeLogin.signOut()
      const resultado = await clienteDeLogin.signIn.social({
        provider: 'google',
        callbackURL: destino,
      })
      if (!resultado.error) return
    } catch {
      // Cai no erro abaixo.
    }
    setAbrindo(false)
    setErro(true)
  }

  return (
    <>
      {comoLink ? (
        <button
          type="button"
          onClick={trocar}
          disabled={abrindo}
          className="text-foreground focus-visible:ring-ring rounded-sm font-semibold underline underline-offset-2 outline-none focus-visible:ring-2"
        >
          {children}
        </button>
      ) : (
        <Button type="button" onClick={trocar} carregando={abrindo && 'Abrindo o Google…'}>
          {children}
        </Button>
      )}
      {erro ? (
        <span role="alert" className="text-perigo text-base">
          Não deu para abrir o Google. Tente de novo.
        </span>
      ) : null}
    </>
  )
}
