'use client'

// Seletor de vendedor (decisões, seção 16; DESIGN.md, 06/12/2026): a pílula do cabeçalho mostra a
// bolinha do estado, o nome do vendedor atual e a seta, para todo mundo (inclusive quem tem um
// vendedor só). Tocar abre "Seus vendedores": o estado de cada um em palavra e, quando cabe, o
// convite a contratar mais um. No celular é uma folha inferior; na barra lateral do computador, um
// menu ancorado no seletor, com as mesmas linhas.
//
// Tocar em outro vendedor troca o vendedor atual (o cookie é gravado no servidor, que confere o id
// contra a conta); tocar no atual abre a página dele. Quem ainda está terminando o cadastro vai
// direto para a criação.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from 'lucide-react'

import { avisar } from '@/components/base/aviso'
import { AvisoFixo } from '@/components/base/aviso-fixo'
import { BlocoEscuro } from '@/components/base/blocos'
import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { ROTA_DE_ASSINATURA } from '@/lib/acesso'
import { cn } from '@/lib/utils'
import {
  caminhoDoVendedor,
  CLASSE_DO_PONTO,
  PRECO_DO_VENDEDOR,
  ROTA_DE_CONTRATAR,
  seloDoVendedor,
  type OfertaDeVendedor,
  type VendedorNaTela,
} from '@/lib/vendedores'

/** O que a casca sabe dos vendedores da conta. Vem do layout, lido do banco. */
export interface VendedoresDaCasca {
  lista: VendedorNaTela[]
  /** O vendedor atual (sempre um da lista). */
  atualId: string
  /** `null`: nada oferece a compra (chave de lançamento desligada). */
  oferta: OfertaDeVendedor | null
  /** A assinatura venceu: todos pararam juntos. */
  assinaturaParada: boolean
}

export function vendedorAtualDaCasca(vendedores: VendedoresDaCasca): VendedorNaTela {
  return vendedores.lista.find((v) => v.id === vendedores.atualId) ?? vendedores.lista[0]
}

/** A bolinha e a palavra do estado do vendedor: nunca só a cor. */
export function SeloDoVendedor({
  vendedor,
  assinaturaParada = false,
  className,
}: {
  vendedor: VendedorNaTela
  assinaturaParada?: boolean
  className?: string
}) {
  const selo = seloDoVendedor(vendedor, assinaturaParada)
  return (
    <span
      data-slot="selo-do-vendedor"
      className={cn('text-muted-foreground flex min-w-0 items-center gap-1.5', className)}
    >
      <span
        aria-hidden="true"
        className={cn('size-2 shrink-0 rounded-full', CLASSE_DO_PONTO[selo.ponto])}
      />
      <span className="min-w-0 truncate">{selo.palavra}</span>
    </span>
  )
}

/** A letra do vendedor numa bolinha de pedra. */
export function LetraDoVendedor({ nome, className }: { nome: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bg-pedra grid size-10 shrink-0 place-items-center rounded-full font-bold',
        className,
      )}
    >
      {(nome.trim()[0] ?? '?').toUpperCase()}
    </span>
  )
}

function Miolo({
  vendedor,
  assinaturaParada,
}: {
  vendedor: VendedorNaTela
  assinaturaParada: boolean
}) {
  return (
    <>
      <LetraDoVendedor nome={vendedor.nome} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{vendedor.nome}</span>
        <SeloDoVendedor vendedor={vendedor} assinaturaParada={assinaturaParada} />
      </span>
    </>
  )
}

/** Grava a escolha no servidor e redesenha a tela com o vendedor novo. */
function useEscolha(aoTerminar: () => void) {
  const roteador = useRouter()
  const [escolhendo, setEscolhendo] = useState<string | null>(null)

  async function escolher(vendedor: VendedorNaTela) {
    setEscolhendo(vendedor.id)
    try {
      const resposta = await fetch('/api/vendedores/atual', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ vendedorId: vendedor.id }),
      })
      if (!resposta.ok) throw new Error('recusado')
      aoTerminar()
      roteador.refresh()
    } catch {
      avisar.erro('Não foi possível trocar de vendedor.', 'Confira sua internet e tente de novo.')
    } finally {
      setEscolhendo(null)
    }
  }

  return { escolher, escolhendo }
}

const CLASSES_DA_LINHA =
  'hover:bg-muted active:bg-muted focus-visible:ring-ring flex min-h-15 w-full cursor-pointer items-center gap-3 rounded-lg border border-transparent px-3 py-2 text-left text-base outline-none focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-60'

/** A lista "Seus vendedores" com o convite a contratar, do jeito da folha. */
function ConteudoDaFolha({
  vendedores,
  aoFechar,
}: {
  vendedores: VendedoresDaCasca
  aoFechar: () => void
}) {
  const { escolher, escolhendo } = useEscolha(aoFechar)
  const { lista, atualId, oferta, assinaturaParada } = vendedores

  return (
    <>
      <ul className="grid gap-1">
        {lista.map((vendedor) => {
          const atual = vendedor.id === atualId
          const classes = cn(CLASSES_DA_LINHA, atual && 'border-petroleo border-[1.5px]')
          // O atual abre a página dele; quem está terminando o cadastro volta à criação.
          if (atual || vendedor.criando) {
            return (
              <li key={vendedor.id}>
                <Link
                  href={caminhoDoVendedor(vendedor)}
                  aria-current={atual ? 'true' : undefined}
                  onClick={aoFechar}
                  className={classes}
                >
                  <Miolo vendedor={vendedor} assinaturaParada={assinaturaParada} />
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-5 shrink-0"
                  />
                </Link>
              </li>
            )
          }
          return (
            <li key={vendedor.id}>
              <button
                type="button"
                disabled={escolhendo !== null}
                aria-busy={escolhendo === vendedor.id || undefined}
                onClick={() => void escolher(vendedor)}
                className={classes}
              >
                <Miolo vendedor={vendedor} assinaturaParada={assinaturaParada} />
              </button>
            </li>
          )
        })}
      </ul>
      <Oferta oferta={oferta} aoFechar={aoFechar} />
    </>
  )
}

function Oferta({ oferta, aoFechar }: { oferta: OfertaDeVendedor | null; aoFechar: () => void }) {
  if (!oferta) return null
  if (oferta.tipo === 'teto') {
    return (
      <p className="text-muted-foreground px-3 pt-2">
        Você tem os 3 vendedores que cabem em uma conta.
      </p>
    )
  }
  if (oferta.tipo === 'assinatura') {
    return (
      <AvisoFixo
        tom="atencao"
        className="mt-2"
        titulo="Para contratar outro vendedor, a assinatura precisa estar em dia."
        acao={
          <Link
            href={ROTA_DE_ASSINATURA}
            onClick={aoFechar}
            className={buttonVariants({ variant: 'branco' })}
          >
            Pagar a assinatura
          </Link>
        }
      />
    )
  }
  if (oferta.tipo === 'linha') {
    return (
      <Link href={ROTA_DE_CONTRATAR} onClick={aoFechar} className={cn(CLASSES_DA_LINHA, 'mt-1')}>
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full border border-dashed"
        >
          <PlusIcon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Contratar mais um vendedor</span>
          <span className="text-muted-foreground block">
            {PRECO_DO_VENDEDOR}/mês ·{' '}
            {oferta.vagasLivres === 1 ? '1 vaga livre' : `${oferta.vagasLivres} vagas livres`}
          </span>
        </span>
        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground size-5 shrink-0" />
      </Link>
    )
  }
  return (
    <BlocoEscuro className="mt-2 gap-1.5">
      <p className="text-xl font-extrabold">Vende mais de uma coisa?</p>
      <p className="text-petroleo-apoio">
        Outro vendedor, com WhatsApp, oferta, campanhas e horário só dele.
      </p>
      <p className="mt-1">
        <span className="text-[1.75rem] leading-none font-extrabold">{PRECO_DO_VENDEDOR}</span>{' '}
        <span className="text-petroleo-apoio">por mês</span>
      </p>
      <Link
        href={ROTA_DE_CONTRATAR}
        onClick={aoFechar}
        className={buttonVariants({ className: 'mt-2 w-full' })}
      >
        Contratar mais um vendedor
      </Link>
    </BlocoEscuro>
  )
}

function rotuloDoSeletor(vendedor: VendedorNaTela, assinaturaParada: boolean): string {
  const { palavra } = seloDoVendedor(vendedor, assinaturaParada)
  return `Vendedor: ${vendedor.nome}. ${palavra}. Abrir seus vendedores.`
}

function MioloDaPilula({
  vendedor,
  assinaturaParada,
}: {
  vendedor: VendedorNaTela
  assinaturaParada: boolean
}) {
  const selo = seloDoVendedor(vendedor, assinaturaParada)
  return (
    <>
      <span
        aria-hidden="true"
        className={cn('size-2 shrink-0 rounded-full', CLASSE_DO_PONTO[selo.ponto])}
      />
      <span className="min-w-0 flex-1 truncate text-left">{vendedor.nome}</span>
      <ChevronDownIcon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
    </>
  )
}

/** A pílula do cabeçalho (celular): abre a folha "Seus vendedores". */
export function SeletorDeVendedor({
  vendedores,
  className,
}: {
  vendedores: VendedoresDaCasca
  className?: string
}) {
  const [aberta, setAberta] = useState(false)
  const atual = vendedorAtualDaCasca(vendedores)
  const selo = seloDoVendedor(atual, vendedores.assinaturaParada)

  return (
    <>
      <button
        type="button"
        data-slot="seletor-de-vendedor"
        data-estado={selo.ponto}
        aria-haspopup="dialog"
        aria-expanded={aberta}
        aria-label={rotuloDoSeletor(atual, vendedores.assinaturaParada)}
        onClick={() => setAberta(true)}
        className={cn(
          'bg-card text-foreground focus-visible:ring-ring active:bg-muted inline-flex h-11 max-w-[min(13.5rem,58vw)] min-w-0 shrink cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm outline-none focus-visible:ring-2',
          className,
        )}
      >
        <MioloDaPilula vendedor={atual} assinaturaParada={vendedores.assinaturaParada} />
      </button>

      <Sheet open={aberta} onOpenChange={setAberta}>
        <SheetContent side="bottom" showCloseButton={false} className="gap-0 px-2">
          <SheetTitle className="px-3 pt-1 pb-2">Seus vendedores</SheetTitle>
          <ConteudoDaFolha vendedores={vendedores} aoFechar={() => setAberta(false)} />
          <div className="h-4" />
        </SheetContent>
      </Sheet>
    </>
  )
}

/**
 * O seletor da barra lateral (computador): fica embaixo da marca e abre um menu no lugar, com as
 * mesmas linhas da folha. O estado do número sai do item "Número" e fica na bolinha daqui.
 */
export function SeletorDeVendedorNaLateral({ vendedores }: { vendedores: VendedoresDaCasca }) {
  const roteador = useRouter()
  const [aberto, setAberto] = useState(false)
  const { escolher } = useEscolha(() => setAberto(false))
  const atual = vendedorAtualDaCasca(vendedores)
  const { oferta, assinaturaParada } = vendedores

  return (
    <DropdownMenu open={aberto} onOpenChange={setAberto}>
      <DropdownMenuTrigger
        data-slot="seletor-de-vendedor"
        aria-label={rotuloDoSeletor(atual, assinaturaParada)}
        className="bg-card hover:bg-muted focus-visible:ring-ring aria-expanded:bg-muted text-foreground mb-3 flex h-11 w-full cursor-pointer items-center gap-2 rounded-full border px-3.5 text-left text-base outline-none focus-visible:ring-2"
      >
        <MioloDaPilula vendedor={atual} assinaturaParada={assinaturaParada} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <p className="px-3 pt-2 pb-1.5 text-lg font-bold">Seus vendedores</p>
        {vendedores.lista.map((vendedor) => {
          const ehAtual = vendedor.id === vendedores.atualId
          return (
            <DropdownMenuItem
              key={vendedor.id}
              aria-current={ehAtual ? 'true' : undefined}
              className={cn(
                'cursor-pointer gap-3 border border-transparent py-2',
                ehAtual && 'border-petroleo border-[1.5px]',
              )}
              onClick={() => {
                if (ehAtual || vendedor.criando) roteador.push(caminhoDoVendedor(vendedor))
                else void escolher(vendedor)
              }}
            >
              <Miolo vendedor={vendedor} assinaturaParada={assinaturaParada} />
            </DropdownMenuItem>
          )
        })}
        {oferta?.tipo === 'teto' ? (
          <p className="text-muted-foreground px-3 py-2">
            Você tem os 3 vendedores que cabem em uma conta.
          </p>
        ) : oferta?.tipo === 'assinatura' ? (
          <DropdownMenuItem render={<Link href={ROTA_DE_ASSINATURA} />} className="cursor-pointer">
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Pagar a assinatura</span>
              <span className="text-muted-foreground block">
                Para contratar outro vendedor, ela precisa estar em dia.
              </span>
            </span>
          </DropdownMenuItem>
        ) : oferta ? (
          <DropdownMenuItem
            render={<Link href={ROTA_DE_CONTRATAR} />}
            className="cursor-pointer gap-3 py-2"
          >
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-full border border-dashed"
            >
              <PlusIcon className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Contratar mais um vendedor</span>
              <span className="text-muted-foreground block">
                {PRECO_DO_VENDEDOR}/mês ·{' '}
                {oferta.vagasLivres === 1 ? '1 vaga livre' : `${oferta.vagasLivres} vagas livres`}
              </span>
            </span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
