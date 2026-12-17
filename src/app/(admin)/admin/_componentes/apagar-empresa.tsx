'use client'

// Confirmação do pedido de apagamento de uma empresa (/admin/apagamento). Sem volta: o fundador
// digita de novo o telefone ou o CNPJ do pedido e escreve o motivo, que fica na auditoria. A rota
// confere os dois de novo (`shared/db/repos/admin/apagamento.ts`).
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'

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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { TAMANHO_MAXIMO_DA_JUSTIFICATIVA } from '@shared/contratos/admin'

/** Só os caracteres que contam na comparação (a rota normaliza do mesmo jeito). */
const comparavel = (texto: string) => texto.toUpperCase().replace(/[^0-9A-Z]/g, '')

export function ApagarEmpresa({
  alvo,
  rotuloDoAlvo,
  resumo,
}: {
  /** O telefone ou o CNPJ como foi buscado (só dígitos, ou o CNPJ sem pontuação). */
  alvo: string
  /** "o CNPJ 12.345.678/0001-90" ou "o telefone +55 11 98765-4321". */
  rotuloDoAlvo: string
  /** O que sai, numa frase ("2 conversas e 3 empresas em 2 contas"). */
  resumo: string
}) {
  const router = useRouter()
  const campoDaConfirmacao = useId()
  const campoDoMotivo = useId()
  const [aberta, setAberta] = useState(false)
  const [trabalhando, setTrabalhando] = useState(false)
  const [confirmacao, setConfirmacao] = useState('')
  const [motivo, setMotivo] = useState('')
  const confere = comparavel(confirmacao) === comparavel(alvo)
  const pronto = confere && motivo.trim() !== ''

  async function apagar() {
    setTrabalhando(true)
    try {
      const resposta = await fetch('/api/admin/apagamento', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alvo, confirmacao, justificativa: motivo.trim() }),
      })
      const corpo = (await resposta.json().catch(() => null)) as {
        erro?: string
        jaAtendido?: boolean
      } | null
      if (!resposta.ok) {
        avisar.erro('Nada foi apagado.', corpo?.erro ?? 'Tente de novo em instantes.')
      } else {
        avisar.sucesso(
          corpo?.jaAtendido ? 'Este pedido já tinha sido atendido.' : 'Empresa apagada.',
          corpo?.jaAtendido
            ? 'Não havia mais nada a apagar, e os números continuam bloqueados.'
            : 'Os números ficaram na lista de bloqueio. Ficou registrado no histórico de ações.',
        )
        setAberta(false)
        setConfirmacao('')
        setMotivo('')
      }
      router.refresh()
    } catch {
      avisar.erro('Nada foi apagado.', 'Confira sua internet e tente de novo.')
    } finally {
      setTrabalhando(false)
    }
  }

  return (
    <>
      <Button variant="destructive" className="max-sm:w-full" onClick={() => setAberta(true)}>
        Apagar a empresa
      </Button>
      <AlertDialog
        open={aberta}
        onOpenChange={(abrir) => (trabalhando ? undefined : setAberta(abrir))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apagar esta empresa de todas as contas?</AlertDialogTitle>
            <AlertDialogDescription>
              Saem {resumo}. Não dá para desfazer. Os números entram na lista de bloqueio e nenhuma
              conta aborda a empresa de novo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div>
            <Label htmlFor={campoDaConfirmacao}>Para confirmar, digite {rotuloDoAlvo}</Label>
            <Input
              id={campoDaConfirmacao}
              autoComplete="off"
              inputMode={/^\d+$/.test(alvo) ? 'numeric' : 'text'}
              value={confirmacao}
              onChange={(evento) => setConfirmacao(evento.target.value)}
              aria-invalid={confirmacao.trim() !== '' && !confere}
              className="mt-1.5"
            />
            {confirmacao.trim() !== '' && !confere ? (
              <p className="text-perigo mt-1.5 text-base">Não é o mesmo do pedido.</p>
            ) : null}
          </div>
          <div>
            <Label htmlFor={campoDoMotivo}>Motivo</Label>
            <Textarea
              id={campoDoMotivo}
              rows={3}
              maxLength={TAMANHO_MAXIMO_DA_JUSTIFICATIVA}
              value={motivo}
              onChange={(evento) => setMotivo(evento.target.value)}
              placeholder="Ex.: pedido do titular por e-mail em 07/12. Fica no histórico."
              className="mt-1.5"
            />
          </div>
          <AlertDialogFooter>
            <Button variant="outline" disabled={trabalhando} onClick={() => setAberta(false)}>
              Voltar
            </Button>
            <Button variant="destructive" disabled={trabalhando || !pronto} onClick={apagar}>
              {trabalhando ? 'Apagando…' : 'Sim, apagar de vez'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
