'use client'

// Erro inesperado numa tela do painel do fundador. Fica dentro da casca do painel (barra lateral no
// computador, topo e barra de baixo no celular): o fundador sai dali pelo menu ou tenta de novo.
// Sem a assistente: o painel do fundador não tem ilustração (decisão do fundador, 10/12/2026). O erro do
// próprio layout não chega aqui e cai em `src/app/error.tsx`, que também tira a assistente no `/admin`.
import { useEffect } from 'react'

import { medidorDasRotas } from '@/app/assinar/medicao'
import { EstadoDeErro } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'
import { buttonVariants } from '@/components/ui/button'

export default function ErroNoPainel({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
    // Erro do servidor (com `digest`) não sai daqui: o servidor já relatou (`onRequestError`).
    medidorDasRotas().erro(error, { tipo_de_falha: 'tela' })
  }, [error])

  return (
    <Pagina largura="estreita">
      <EstadoDeErro
        titulo="Algo deu errado nesta tela"
        descricao="Tente de novo; se continuar, veja o erro no Sentry."
        aoTentarDeNovo={reset}
        ilustracao={false}
        acao={
          // Link comum, de propósito: recarrega tudo depois de um erro.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a href="/admin" className={buttonVariants({ variant: 'secondary' })}>
            Voltar ao painel
          </a>
        }
      />
    </Pagina>
  )
}
