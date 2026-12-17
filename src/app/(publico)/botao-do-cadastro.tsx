'use client'

import Link, { useLinkStatus } from 'next/link'

import { ROTA_DO_CADASTRO } from '@/content/venda'

/** O texto do botão: enquanto o cadastro abre, vira gerúndio (mockup, quadro 09). */
function Texto({ texto }: { texto: string }) {
  const { pending } = useLinkStatus()
  return (
    <span className="bt-texto" data-carregando={pending || undefined} aria-live="polite">
      {pending ? 'Abrindo o cadastro' : texto}
    </span>
  )
}

/**
 * Botão que leva ao cadastro (`/comecar`; quem não entrou passa antes pelo login). Sem
 * pré-carregamento: a rota é guardada por sessão.
 */
export function BotaoDoCadastro({
  texto,
  fantasma = false,
}: {
  texto: string
  fantasma?: boolean
}) {
  return (
    <Link
      href={ROTA_DO_CADASTRO}
      prefetch={false}
      className={fantasma ? 'bt bt--fantasma bt-cadastro' : 'bt bt-cadastro'}
    >
      <Texto texto={texto} />
    </Link>
  )
}
