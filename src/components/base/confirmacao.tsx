'use client'

import { useState, type ReactNode } from 'react'

import { avisar } from '@/components/base/aviso'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

/**
 * Pergunta antes de uma ação que pesa (pausar campanha, marcar como perdido, desconectar o
 * número, cancelar a assinatura). O título é a pergunta; o botão de confirmar repete o verbo
 * ("Sim, pausar"), nunca só "OK". Use `perigosa` só quando não tiver volta (o botão fica vermelho).
 *
 *   const [aberta, setAberta] = useState(false)
 *   <Button onClick={() => setAberta(true)}>Pausar</Button>
 *   <Confirmacao
 *     aberta={aberta}
 *     aoMudar={setAberta}
 *     titulo="Pausar esta campanha?"
 *     descricao="O PJ Closer para de abordar novas empresas. As conversas em andamento continuam."
 *     textoConfirmar="Sim, pausar"
 *     textoTrabalhando="Pausando…"
 *     aoConfirmar={pausar}
 *   />
 *
 * `children` (opcional) entra entre o texto e os botões: campos que acompanham a confirmação, como a
 * pergunta do motivo no cancelamento.
 *
 * `aoConfirmar` pode ser assíncrona: o botão mostra que está trabalhando e a janela fecha quando
 * ela termina. Se ela lançar erro, a janela continua aberta e aparece um aviso.
 */
export function Confirmacao({
  aberta,
  aoMudar,
  titulo,
  descricao,
  textoConfirmar = 'Confirmar',
  textoCancelar = 'Voltar',
  textoTrabalhando,
  perigosa = false,
  aoConfirmar,
  children,
}: {
  aberta: boolean
  aoMudar: (aberta: boolean) => void
  titulo: ReactNode
  descricao?: ReactNode
  textoConfirmar?: string
  textoCancelar?: string
  /** O verbo do botão enquanto a ação roda ("Pausando…"). */
  textoTrabalhando?: string
  perigosa?: boolean
  aoConfirmar: () => void | Promise<void>
  children?: ReactNode
}) {
  const [trabalhando, setTrabalhando] = useState(false)

  async function confirmar() {
    setTrabalhando(true)
    try {
      await aoConfirmar()
      aoMudar(false)
    } catch {
      avisar.erro('Não deu certo.', 'Tente de novo em instantes.')
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <AlertDialog open={aberta} onOpenChange={(abrir) => (trabalhando ? undefined : aoMudar(abrir))}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{titulo}</AlertDialogTitle>
          {descricao ? <AlertDialogDescription>{descricao}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <Button variant="secondary" disabled={trabalhando} onClick={() => aoMudar(false)}>
            {textoCancelar}
          </Button>
          <Button
            variant={perigosa ? 'destructive' : 'default'}
            carregando={trabalhando ? (textoTrabalhando ?? true) : false}
            onClick={confirmar}
          >
            {textoConfirmar}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
