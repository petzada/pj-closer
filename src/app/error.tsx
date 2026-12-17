'use client'

// Erro inesperado em qualquer tela. O detalhe técnico vai para o console e para o Sentry (pela rota
// `/api/erros`, com ou sem login); para o usuário, só o que aconteceu e o que fazer.
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

import { medidorDasRotas } from '@/app/assinar/medicao'

import { EstadoDeErro } from '@/components/base/estados'
import { TelaCentral } from '@/components/base/tela-central'
import { buttonVariants } from '@/components/ui/button'

export default function Erro({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  // O erro do layout do painel do fundador cai aqui (o `error.tsx` de `(admin)` não alcança o
  // próprio layout): lá não tem ilustração (decisão do fundador, 10/12/2026).
  const noPainelDoFundador = /^\/admin(\/|$)/.test(usePathname() ?? '')
  useEffect(() => {
    console.error(error)
    // Erro do servidor (com `digest`) não sai daqui: o servidor já relatou (`onRequestError`).
    medidorDasRotas().erro(error, { tipo_de_falha: 'tela' })
  }, [error])

  return (
    <TelaCentral>
      <EstadoDeErro
        titulo={<span className="text-2xl">Algo deu errado por aqui</span>}
        descricao="O problema foi do nosso lado, não seu. Tente de novo; se continuar, volte daqui a alguns minutos."
        aoTentarDeNovo={reset}
        ilustracao={!noPainelDoFundador}
        acao={
          // Navegação completa de propósito: recarrega tudo depois de um erro.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/" className={buttonVariants({ variant: 'ghost' })}>
            Voltar para o início
          </a>
        }
      />
    </TelaCentral>
  )
}
