'use client'

// Erro no próprio layout raiz (o `error.tsx` não alcança): a página inteira é trocada por esta. O
// detalhe vai para o console e para o Sentry (rota `/api/erros`); para a pessoa, uma saída simples.
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

import { medidorDasRotas } from '@/app/assinar/medicao'
import { Ilustracao } from '@/components/base/ilustracao'
import './globals.css'

export default function ErroGeral({ error }: { error: Error & { digest?: string } }) {
  // No painel do fundador (`/admin`) não tem ilustração (decisão do fundador, 10/12/2026).
  const noPainelDoFundador = /^\/admin(\/|$)/.test(usePathname() ?? '')
  useEffect(() => {
    console.error(error)
    // Erro do servidor (com `digest`) não sai daqui: o servidor já relatou (`onRequestError`).
    medidorDasRotas().erro(error, { tipo_de_falha: 'layout' })
  }, [error])

  return (
    <html lang="pt-BR">
      <body>
        <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
          {noPainelDoFundador ? null : (
            <Ilustracao pose="preocupada" tamanho="m" sombra prioridade />
          )}
          <h1 className="text-2xl font-semibold">Algo deu errado por aqui</h1>
          <p className="text-muted-foreground max-w-sm">
            O problema foi do nosso lado, não seu. Recarregue a página; se continuar, volte daqui a
            alguns minutos.
          </p>
          {/* Navegação completa de propósito: recarrega tudo depois de um erro. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className="underline">
            Voltar para o início
          </a>
        </main>
      </body>
    </html>
  )
}
