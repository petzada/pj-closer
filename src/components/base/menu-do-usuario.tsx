'use client'

import Link from 'next/link'
import { CircleUserIcon, LoaderCircleIcon, LogOutIcon } from 'lucide-react'

import { useSair } from '@/components/base/hooks/use-sair'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export interface UsuarioDaCasca {
  nome: string
  email: string
  imagem: string | null
}

export function iniciais(nome: string) {
  const partes = nome.trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return '?'
  const primeira = partes[0][0]
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] : ''
  return (primeira + ultima).toUpperCase()
}

/**
 * A conta no pé da barra lateral (computador): foto e nome; abre o menu com os dados da pessoa,
 * Conta e "Sair da conta". No celular isso tudo está na folha "Mais".
 */
export function MenuDoUsuario({ usuario }: { usuario: UsuarioDaCasca }) {
  const { sair, saindo } = useSair()
  const nome = usuario.nome.trim() || 'Você'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Menu de ${nome}`}
        className="hover:bg-muted focus-visible:ring-ring aria-expanded:bg-muted text-foreground flex h-11 w-full cursor-pointer items-center gap-3 rounded-md px-2.5 text-left text-base outline-none focus-visible:ring-2"
      >
        <Avatar size="sm" className="size-7">
          {usuario.imagem ? (
            <AvatarImage src={usuario.imagem} alt="" referrerPolicy="no-referrer" />
          ) : null}
          <AvatarFallback>{iniciais(usuario.nome)[0]}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1 truncate">{nome}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <div className="px-3 py-2.5">
          <p className="truncate text-base font-bold">{usuario.nome}</p>
          <p className="text-muted-foreground truncate text-base">{usuario.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/conta" />}>
          <CircleUserIcon />
          Conta
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={saindo}
          aria-busy={saindo || undefined}
          onClick={sair}
        >
          {saindo ? <LoaderCircleIcon className="animate-spin" /> : <LogOutIcon />}
          Sair da conta
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
