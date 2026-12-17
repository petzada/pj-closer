'use client'

// Seção da novidade das empresas novas da Receita em /admin/recuperacao: a chave liga/desliga, os
// links para ver os dois e-mails antes de ligar e os números do envio.
import { useState } from 'react'
import { useRouter } from 'next/navigation'

import type { ResumoDaNovidade } from '@shared/db/repos/novidade-da-receita/novidade-da-receita'
import { avisar } from '@/components/base/aviso'
import { Confirmacao } from '@/components/base/confirmacao'
import { Secao } from '@/components/base/pagina'
import { Button, buttonVariants } from '@/components/ui/button'
import { numero } from './formatos'
import { GradeDeNumeros, Numero } from './tabela'

function ChaveDaNovidade({ ligada }: { ligada: boolean }) {
  const router = useRouter()
  const [mudando, setMudando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)

  async function mudar() {
    setMudando(true)
    let erro: string | null = null
    try {
      const resposta = await fetch('/api/admin/novidade-da-receita', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ligada: !ligada }),
      })
      if (!resposta.ok) {
        const lido = (await resposta.json().catch(() => null)) as { erro?: string } | null
        erro = lido?.erro ?? 'Tente de novo em instantes.'
      }
    } catch {
      erro = 'Confira sua internet e tente de novo.'
    }
    setMudando(false)
    if (erro) {
      avisar.erro('O e-mail da novidade não mudou.', erro)
      return
    }
    avisar.sucesso(
      ligada ? 'E-mail da novidade desligado.' : 'E-mail da novidade ligado.',
      ligada
        ? 'Nenhuma conta nova entra na fila, e os que estavam nela não saem.'
        : 'Os primeiros entram na fila em até 5 minutos, 25 contas por vez.',
    )
    router.refresh()
  }

  return (
    <>
      {/* Ligar manda e-mail a todas as contas da fila: pergunta antes. Desligar é direto. */}
      <Button
        variant={ligada ? 'outline' : 'default'}
        disabled={mudando}
        onClick={() => (ligada ? mudar() : setConfirmando(true))}
      >
        {mudando ? 'Mudando...' : ligada ? 'Desligar o envio' : 'Ligar o envio'}
      </Button>
      <Confirmacao
        aberta={confirmando}
        aoMudar={setConfirmando}
        titulo="Ligar o e-mail da novidade?"
        descricao="Todas as contas que ainda não receberam entram na fila, 25 por vez, a partir de 5 minutos. E-mail enviado não volta."
        textoConfirmar="Sim, ligar o envio"
        aoConfirmar={mudar}
      />
    </>
  )
}

export function SecaoDaNovidade({ resumo }: { resumo: ResumoDaNovidade }) {
  return (
    <Secao
      titulo="Novidade: empresas novas da Receita"
      descricao="Um e-mail por conta, sem desconto: quem nunca assinou vai para o /assinar; quem já pagou e saiu é convidado a falar com você no WhatsApp de suporte."
      acoes={
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/admin/novidade-da-receita/previa?publico=nao_assinou"
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline' })}
          >
            Ver o e-mail de quem não assinou
          </a>
          <a
            href="/api/admin/novidade-da-receita/previa?publico=saiu"
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline' })}
          >
            Ver o e-mail de quem saiu
          </a>
          <ChaveDaNovidade ligada={resumo.ligada} />
        </div>
      }
    >
      <GradeDeNumeros>
        <Numero
          rotulo="Faltam (não assinaram)"
          valor={numero(resumo.faltam.naoAssinou)}
          detalhe="Ainda não entraram na fila"
        />
        <Numero
          rotulo="Faltam (saíram)"
          valor={numero(resumo.faltam.saiu)}
          detalhe="Já pagaram e não assinam mais"
        />
        <Numero rotulo="Na fila" valor={numero(resumo.naFila)} />
        <Numero rotulo="Enviados" valor={numero(resumo.enviados)} />
        <Numero rotulo="Abertos" valor={numero(resumo.abertos)} />
        <Numero rotulo="Clicados" valor={numero(resumo.clicados)} />
      </GradeDeNumeros>
    </Secao>
  )
}
