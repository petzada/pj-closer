'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { clienteDeLogin } from '@/lib/login-cliente'

/** Encerra a sessão e volta para a tela de login. Uso: `const { sair, saindo } = useSair()`. */
export function useSair() {
  const roteador = useRouter()
  const [saindo, setSaindo] = useState(false)

  const sair = useCallback(async () => {
    setSaindo(true)
    try {
      const resultado = await clienteDeLogin.signOut()
      if (resultado.error) throw new Error('falha ao sair')
      roteador.replace('/entrar')
      // Descarta as telas guardadas em memória, que eram da sessão encerrada.
      roteador.refresh()
    } catch {
      setSaindo(false)
      avisar.erro('Não foi possível sair agora.', 'Confira sua internet e tente de novo.')
    }
  }, [roteador])

  return { sair, saindo }
}
