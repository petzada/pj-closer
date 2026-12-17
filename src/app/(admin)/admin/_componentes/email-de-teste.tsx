'use client'

// Botão "Enviar e-mail de teste" da tela do motor (T47): manda um e-mail pela MillionSend para o
// contato do fundador, para conferir que o envio está funcionando em produção.
import { useState } from 'react'

import { avisar } from '@/components/base/aviso'
import { Button } from '@/components/ui/button'

export function EmailDeTeste({ destino }: { destino: string }) {
  const [enviando, setEnviando] = useState(false)

  async function enviar() {
    setEnviando(true)
    try {
      const resposta = await fetch('/api/admin/email-de-teste', { method: 'POST' })
      const corpo = (await resposta.json().catch(() => null)) as { erro?: string } | null
      if (resposta.ok) {
        avisar.sucesso('E-mail de teste enviado.', `Confira a caixa de entrada de ${destino}.`)
      } else {
        avisar.erro('O e-mail de teste não saiu.', corpo?.erro ?? 'Tente de novo em instantes.')
      }
    } catch {
      avisar.erro('O e-mail de teste não saiu.', 'Confira sua internet e tente de novo.')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Button variant="outline" disabled={enviando} onClick={enviar}>
      {enviando ? 'Enviando...' : 'Enviar e-mail de teste'}
    </Button>
  )
}
