'use client'

// Botões da tela de recuperação: a chave liga/desliga da campanha e o aviso de teste do Telegram.
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { avisar } from '@/components/base/aviso'
import { Confirmacao } from '@/components/base/confirmacao'
import { Button } from '@/components/ui/button'

async function pedir(caminho: string, corpo?: unknown): Promise<string | null> {
  try {
    const resposta = await fetch(caminho, {
      method: 'POST',
      ...(corpo === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) }),
    })
    if (resposta.ok) return null
    const lido = (await resposta.json().catch(() => null)) as { erro?: string } | null
    return lido?.erro ?? 'Tente de novo em instantes.'
  } catch {
    return 'Confira sua internet e tente de novo.'
  }
}

export function ChaveDaCampanha({ ligada }: { ligada: boolean }) {
  const router = useRouter()
  const [mudando, setMudando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)

  async function mudar() {
    setMudando(true)
    const erro = await pedir('/api/admin/recuperacao', { ligada: !ligada })
    setMudando(false)
    if (erro) {
      avisar.erro('A campanha não mudou.', erro)
      return
    }
    avisar.sucesso(
      ligada ? 'Campanha desligada.' : 'Campanha ligada.',
      ligada
        ? 'Nenhuma oferta nova abre e os e-mails que estavam na fila não saem.'
        : 'As ofertas voltam a abrir em até 5 minutos.',
    )
    router.refresh()
  }

  return (
    <>
      {/* Ligar volta a mandar ofertas por e-mail: pergunta antes. Desligar é direto. */}
      <Button
        variant={ligada ? 'outline' : 'default'}
        disabled={mudando}
        onClick={() => (ligada ? mudar() : setConfirmando(true))}
      >
        {mudando ? 'Mudando...' : ligada ? 'Desligar a campanha' : 'Ligar a campanha'}
      </Button>
      <Confirmacao
        aberta={confirmando}
        aoMudar={setConfirmando}
        titulo="Ligar a campanha de recuperação?"
        descricao="As ofertas voltam a abrir em até 5 minutos e os e-mails saem para quem se encaixa. E-mail enviado não volta."
        textoConfirmar="Sim, ligar a campanha"
        aoConfirmar={mudar}
      />
    </>
  )
}

export function TelegramDeTeste() {
  const [enviando, setEnviando] = useState(false)

  async function enviar() {
    setEnviando(true)
    const erro = await pedir('/api/admin/telegram-de-teste')
    setEnviando(false)
    if (erro) avisar.erro('O aviso de teste não entrou na fila.', erro)
    else avisar.sucesso('Aviso de teste na fila.', 'Ele chega no Telegram em até um minuto.')
  }

  return (
    <Button variant="outline" disabled={enviando} onClick={enviar}>
      {enviando ? 'Enviando...' : 'Testar o Telegram'}
    </Button>
  )
}
