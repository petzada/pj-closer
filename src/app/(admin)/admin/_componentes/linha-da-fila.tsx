'use client'

// Uma linha da fila "Para fazer" (`design/telas/admin-novo.html`, quadros 01, 03 e 10): o tipo,
// o nome, desde quando e o contexto, com o botão de resolver na própria linha (branco com
// contorno; a segunda opção só texto). Só a devolução pede confirmação, porque não tem volta.
//
// Estados da linha: resolvendo (o botão mantém o tamanho e mostra o verbo), já resolvida (diz
// "Já resolvido", apaga e some na próxima leitura) e falhou (o erro no lugar do contexto, com
// "Tentar de novo").
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CheckIcon, ExternalLinkIcon, TriangleAlertIcon } from 'lucide-react'

import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import type { LinhaMarcavel } from '@shared/db/repos/admin/marcas-da-fila'
import { cn } from '@/lib/utils'
import { marcarNaFila } from '../acoes-da-fila'
import { Selo, type TomDoSelo } from './pecas'

/** O que o botão faz ao ser tocado. */
export type Execucao =
  | { tipo: 'rota'; caminho: string; corpo: Record<string, unknown> }
  | { tipo: 'marca'; linha: LinhaMarcavel }

export type AcaoDaLinha =
  | { tipo: 'link'; rotulo: string; href: string; externo?: boolean }
  | {
      tipo: 'executar'
      rotulo: string
      /** O verbo enquanto trabalha ("Devolvendo…"). */
      verbo: string
      execucao: Execucao
      /** Pede confirmação antes (só a devolução, que não tem volta). */
      confirmar?: { titulo: string; conta: string; valor: string; detalhe: string; botao: string }
    }

export interface LinhaDaFilaNaTela {
  chave: string
  selo: { rotulo: string; tom: TomDoSelo }
  nome: string
  /** "há 2 dias"; `null` no suporte, que já diz o tempo no contexto. */
  tempo: string | null
  contexto: string
  /** A ação principal primeiro; a segunda sai só em texto. */
  acoes: AcaoDaLinha[]
}

type Estado =
  | { fase: 'parada' }
  | { fase: 'resolvendo'; indice: number }
  | { fase: 'resolvida' }
  | { fase: 'falhou'; indice: number; mensagem: string }

type Resultado = { ok: true } | { ok: false; jaResolvida: boolean; mensagem: string }

async function executar(execucao: Execucao): Promise<Resultado> {
  try {
    if (execucao.tipo === 'marca') return await marcarNaFila(execucao.linha)
    const resposta = await fetch(execucao.caminho, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(execucao.corpo),
    })
    if (resposta.ok) return { ok: true }
    const corpo = (await resposta.json().catch(() => null)) as { erro?: string } | null
    return {
      ok: false,
      // 404 e 409: alguém (ou o motor) já resolveu por fora.
      jaResolvida: resposta.status === 404 || resposta.status === 409,
      mensagem: corpo?.erro ?? 'Tente de novo em instantes.',
    }
  } catch {
    return { ok: false, jaResolvida: false, mensagem: 'Confira sua internet e tente de novo.' }
  }
}

const BOTAO_DA_LINHA =
  'h-11 bg-white px-[18px] text-foreground border-border hover:bg-pedra max-sm:flex-1 max-sm:px-3'
const SEGUNDO_DA_LINHA =
  'h-11 border-transparent bg-transparent px-3 text-muted-foreground hover:bg-pedra hover:text-foreground max-sm:flex-1'

export function LinhaDaFila({ linha }: { linha: LinhaDaFilaNaTela }) {
  const router = useRouter()
  const [estado, setEstado] = useState<Estado>({ fase: 'parada' })
  const [confirmando, setConfirmando] = useState<number | null>(null)

  async function rodar(indice: number) {
    const acao = linha.acoes[indice]
    if (acao?.tipo !== 'executar') return
    setConfirmando(null)
    setEstado({ fase: 'resolvendo', indice })
    const resultado = await executar(acao.execucao)
    if (resultado.ok || resultado.jaResolvida) {
      setEstado({ fase: 'resolvida' })
      // A linha some na próxima leitura da fila.
      window.setTimeout(() => router.refresh(), 1500)
      return
    }
    setEstado({ fase: 'falhou', indice, mensagem: resultado.mensagem })
  }

  const ocupada = estado.fase === 'resolvendo'
  const confirmar = confirmando === null ? null : linha.acoes[confirmando]

  let acoes: ReactNode
  if (estado.fase === 'resolvida') {
    acoes = (
      <span className="text-sucesso inline-flex items-center gap-2 font-semibold">
        <CheckIcon aria-hidden className="size-[22px]" />
        Já resolvido
      </span>
    )
  } else {
    acoes = linha.acoes.map((acao, indice) => {
      const classe = indice === 0 ? BOTAO_DA_LINHA : SEGUNDO_DA_LINHA
      if (acao.tipo === 'link') {
        return acao.externo ? (
          <a
            key={acao.rotulo}
            href={acao.href}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline', className: classe })}
          >
            {acao.rotulo}
            <ExternalLinkIcon aria-hidden className="size-[18px]" />
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        ) : (
          <Link
            key={acao.rotulo}
            href={acao.href}
            className={buttonVariants({ variant: 'outline', className: classe })}
          >
            {acao.rotulo}
          </Link>
        )
      }
      const trabalhando = estado.fase === 'resolvendo' && estado.indice === indice
      const deNovo = estado.fase === 'falhou' && estado.indice === indice
      return (
        <Button
          key={acao.rotulo}
          variant="outline"
          className={cn(classe, ocupada && 'opacity-45')}
          disabled={ocupada}
          aria-busy={trabalhando || undefined}
          onClick={() => (acao.confirmar ? setConfirmando(indice) : void rodar(indice))}
        >
          {trabalhando ? acao.verbo : deNovo ? 'Tentar de novo' : acao.rotulo}
        </Button>
      )
    })
  }

  return (
    <li
      data-linha={linha.chave}
      className={cn(
        'grid items-center gap-2 border-b py-4 sm:min-h-[77px] sm:grid-cols-[172px_minmax(0,1fr)_auto] sm:gap-4 sm:py-3.5 sm:first:border-t',
        estado.fase === 'resolvida' && 'opacity-50',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <Selo tom={linha.selo.tom}>{linha.selo.rotulo}</Selo>
        {linha.tempo ? (
          <span className="text-muted-foreground text-sm sm:hidden">{linha.tempo}</span>
        ) : null}
      </span>
      <div className="min-w-0">
        <p className="truncate font-bold">{linha.nome}</p>
        {estado.fase === 'falhou' ? (
          <p role="alert" className="text-perigo inline-flex items-center gap-1.5 font-semibold">
            <TriangleAlertIcon aria-hidden className="size-[18px] shrink-0" />
            {estado.mensagem}
          </p>
        ) : (
          <p className="text-muted-foreground line-clamp-2">
            {linha.tempo ? <span className="max-sm:hidden">{linha.tempo} · </span> : null}
            {linha.contexto}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">{acoes}</div>

      {confirmar?.tipo === 'executar' && confirmar.confirmar ? (
        <Dialog open onOpenChange={(abrir) => (abrir ? null : setConfirmando(null))}>
          <DialogContent
            showCloseButton={false}
            className="gap-3.5 rounded-[26px] p-7 sm:max-w-[500px]"
          >
            <DialogTitle className="text-[1.375rem] font-bold">
              {confirmar.confirmar.titulo}
            </DialogTitle>
            <div className="bg-pedra rounded-2xl px-4 py-3.5">
              <p className="text-muted-foreground text-sm">{confirmar.confirmar.conta}</p>
              <p className="text-[1.75rem] leading-tight font-extrabold">
                {confirmar.confirmar.valor}
              </p>
              <p className="text-muted-foreground">{confirmar.confirmar.detalhe}</p>
            </div>
            <p className="text-perigo flex items-center gap-2 font-semibold">
              <TriangleAlertIcon aria-hidden className="size-[22px]" />
              Não dá para desfazer.
            </p>
            <DialogDescription className="text-muted-foreground text-base">
              O dinheiro volta para a conta de quem pagou em alguns minutos.
            </DialogDescription>
            <DialogFooter className="mt-2 gap-2 sm:justify-end">
              <Button variant="secondary" onClick={() => setConfirmando(null)}>
                Agora não
              </Button>
              <Button variant="destructive" onClick={() => void rodar(confirmando!)}>
                {confirmar.confirmar.botao}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </li>
  )
}
