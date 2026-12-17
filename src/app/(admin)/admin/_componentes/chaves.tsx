'use client'

// Chaves de lançamento em linhas (Ajustes, `design/telas/admin-novo.html`, quadros 31 e 32): o
// nome, o que muda para o cliente e o estado com a palavra ao lado. Ligar e desligar pedem
// confirmação, que diz o que acontece com quem já usa; o botão é petróleo (a chave tem volta).
// Quem grava e audita são as rotas de `/api/admin`.
import { useState, type ReactNode } from 'react'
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
import { cn } from '@/lib/utils'
import type { ModoDosVendedoresAdicionais } from '@shared/assinatura/adicional'

type Resultado = { ok: true } | { ok: false; erro: string }

async function postar(caminho: string, corpo: Record<string, unknown>): Promise<Resultado> {
  try {
    const resposta = await fetch(caminho, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
    })
    if (resposta.ok) return { ok: true }
    const lido = (await resposta.json().catch(() => null)) as { erro?: string } | null
    return { ok: false, erro: lido?.erro ?? 'Tente de novo em instantes.' }
  } catch {
    return { ok: false, erro: 'Confira sua internet e tente de novo.' }
  }
}

/** Uma linha da lista de chaves. */
export function LinhaDaChave({
  titulo,
  apoio,
  children,
}: {
  titulo: string
  apoio: ReactNode
  children: ReactNode
}) {
  return (
    // Em linha quando cabe; na tela estreita do computador (1024 px, com a lista de seções ao lado)
    // a chave de três posições desce para baixo do texto em vez de passar por cima dele.
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b py-[15px] first:border-t">
      <div className="min-w-[220px] flex-1">
        <p className="font-bold">{titulo}</p>
        <p className="text-muted-foreground">{apoio}</p>
      </div>
      {children}
    </div>
  )
}

/** A janela de confirmação das chaves. */
function Confirmacao({
  aberta,
  titulo,
  descricao,
  textoConfirmar,
  aoFechar,
  aoConfirmar,
}: {
  aberta: boolean
  titulo: string
  descricao: string
  textoConfirmar: string
  aoFechar: () => void
  aoConfirmar: () => Promise<Resultado>
}) {
  const router = useRouter()
  const [trabalhando, setTrabalhando] = useState(false)

  async function confirmar() {
    setTrabalhando(true)
    const resultado = await aoConfirmar()
    setTrabalhando(false)
    if (!resultado.ok) {
      avisar.erro('A chave não mudou.', resultado.erro)
      return
    }
    avisar.sucesso('Chave mudada.', 'Vale na hora e ficou no histórico.')
    aoFechar()
    router.refresh()
  }

  return (
    <AlertDialog open={aberta} onOpenChange={(abrir) => (trabalhando || abrir ? null : aoFechar())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{titulo}</AlertDialogTitle>
          <AlertDialogDescription>{descricao}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="secondary" disabled={trabalhando} onClick={aoFechar}>
            Agora não
          </Button>
          <Button disabled={trabalhando} onClick={confirmar}>
            {trabalhando ? 'Um instante…' : textoConfirmar}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export interface TextosDaChave {
  ligar: { titulo: string; descricao: string }
  desligar: { titulo: string; descricao: string }
}

/** Interruptor de duas posições, com a palavra ao lado ("Ligada"/"Desligada"). */
export function Interruptor({
  nome,
  ligada,
  caminho,
  campo,
  textos,
}: {
  /** Nome da chave, para o leitor de tela. */
  nome: string
  ligada: boolean
  /** Rota de `/api/admin` que grava a chave. */
  caminho: string
  /** Nome do campo no corpo do pedido (`ligada` ou `ligado`, como cada rota espera). */
  campo: 'ligada' | 'ligado'
  textos: TextosDaChave
}) {
  const [aberta, setAberta] = useState(false)
  const texto = ligada ? textos.desligar : textos.ligar
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={ligada}
        aria-label={nome}
        onClick={() => setAberta(true)}
        className="focus-visible:ring-ring inline-flex w-[152px] items-center gap-2.5 rounded-full font-semibold outline-none focus-visible:ring-2"
      >
        <span
          aria-hidden
          className={cn(
            'relative h-8 w-[52px] shrink-0 rounded-full transition-colors',
            ligada ? 'bg-petroleo' : 'bg-input',
          )}
        >
          <span
            className={cn(
              'absolute top-1 size-6 rounded-full bg-white transition-[left]',
              ligada ? 'left-6' : 'left-1',
            )}
          />
        </span>
        {ligada ? 'Ligada' : 'Desligada'}
      </button>
      <Confirmacao
        aberta={aberta}
        titulo={texto.titulo}
        descricao={texto.descricao}
        textoConfirmar={ligada ? 'Sim, desligar' : 'Sim, ligar'}
        aoFechar={() => setAberta(false)}
        aoConfirmar={() => postar(caminho, { [campo]: !ligada })}
      />
    </>
  )
}

interface Posicao<T extends string> {
  valor: T
  rotulo: string
  /** O que acontece ao mudar para esta posição (vai na confirmação). */
  efeito: string
}

function Segmentado<T extends string>({
  nome,
  atual,
  posicoes,
  mudar,
}: {
  nome: string
  atual: T
  posicoes: Posicao<T>[]
  mudar: (valor: T) => Promise<Resultado>
}) {
  const [pedido, setPedido] = useState<Posicao<T> | null>(null)
  return (
    <>
      <div role="group" aria-label={nome} className="bg-pedra inline-flex rounded-full p-1">
        {posicoes.map((p) => (
          <button
            key={p.valor}
            type="button"
            aria-pressed={p.valor === atual}
            onClick={() => (p.valor === atual ? null : setPedido(p))}
            className={cn(
              'focus-visible:ring-ring inline-flex h-9 items-center rounded-full px-3.5 font-semibold whitespace-nowrap outline-none focus-visible:ring-2',
              p.valor === atual ? 'bg-petroleo text-white' : 'text-foreground',
            )}
          >
            {p.rotulo}
          </button>
        ))}
      </div>
      <Confirmacao
        aberta={pedido !== null}
        titulo={`Mudar ${nome.toLowerCase()} para “${pedido?.rotulo ?? ''}”?`}
        descricao={pedido?.efeito ?? ''}
        textoConfirmar="Sim, mudar"
        aoFechar={() => setPedido(null)}
        aoConfirmar={() => (pedido ? mudar(pedido.valor) : Promise.resolve({ ok: true }))}
      />
    </>
  )
}

const POSICOES_DOS_VENDEDORES: Posicao<ModoDosVendedoresAdicionais>[] = [
  {
    valor: 'cartao',
    rotulo: 'Cartão',
    efeito: 'Todas as contas compram vendedor a mais só no cartão. Quem já comprou continua.',
  },
  {
    valor: 'cartao_e_pix',
    rotulo: 'Cartão e Pix',
    efeito:
      'A compra vale também no Pix Automático, com uma autorização por vendedor. Quem já comprou continua.',
  },
  {
    valor: 'desligado',
    rotulo: 'Desligado',
    efeito: 'Ninguém novo compra vendedor a mais. Desligar não mexe em quem já comprou.',
  },
]

export function ChaveDosVendedoresEmLinha({ modo }: { modo: ModoDosVendedoresAdicionais }) {
  return (
    <Segmentado
      nome="Vendedores adicionais"
      atual={modo}
      posicoes={POSICOES_DOS_VENDEDORES}
      mudar={(valor) => postar('/api/admin/vendedores-adicionais', { modo: valor })}
    />
  )
}
