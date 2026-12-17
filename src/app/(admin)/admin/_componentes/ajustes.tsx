'use client'

// A lista de seções de Ajustes, à esquerda (`design/telas/admin-novo.html`, capítulo 6).
import Link from 'next/link'
import { usePathname } from 'next/navigation'

import { cn } from '@/lib/utils'

export const SECOES_DOS_AJUSTES = [
  { href: '/admin/ajustes', rotulo: 'Chaves de lançamento' },
  { href: '/admin/ajustes/bloqueio', rotulo: 'Bloqueio' },
  { href: '/admin/ajustes/apagamento', rotulo: 'Apagamento' },
  { href: '/admin/ajustes/emails', rotulo: 'Campanhas de e-mail' },
  { href: '/admin/ajustes/testes', rotulo: 'Testes' },
  { href: '/admin/ajustes/historico', rotulo: 'Histórico' },
] as const

export function SecoesDosAjustes() {
  const caminho = usePathname()
  return (
    <nav aria-label="Seções dos ajustes" className="flex flex-col gap-0.5">
      {SECOES_DOS_AJUSTES.map((secao) => {
        const ativa = caminho === secao.href
        return (
          <Link
            key={secao.href}
            href={secao.href}
            aria-current={ativa ? 'page' : undefined}
            className={cn(
              'focus-visible:ring-ring flex h-11 items-center rounded-xl px-3.5 font-semibold outline-none focus-visible:ring-2',
              ativa ? 'bg-pedra text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {secao.rotulo}
          </Link>
        )
      })}
    </nav>
  )
}
