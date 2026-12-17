'use client'

// Erro inesperado numa tela da área logada. Fica dentro da casca: a navegação continua na tela e a
// pessoa sai dali por ela, tenta de novo ou abre o chat de suporte. O detalhe técnico vai para o console e para o Sentry (rota `/api/erros`).
import { useEffect } from 'react'

import { medidorDasRotas } from '@/app/assinar/medicao'
import { EstadoDeErro } from '@/components/base/estados'
import { Pagina } from '@/components/base/pagina'
import { LINK_DO_SUPORTE } from '@/components/base/suporte'
import { buttonVariants } from '@/components/ui/button'

export default function ErroNaAreaLogada({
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
        descricao="O problema foi do nosso lado, não seu. Tente de novo; se continuar, fale com o suporte."
        aoTentarDeNovo={reset}
        acao={
          // `#suporte` abre o chat (o chat intercepta o link).
          <>
            {/* Link comum, de propósito: recarrega tudo depois de um erro. */}
            <a href="/inicio" className={buttonVariants({ variant: 'secondary' })}>
              Ir para o início
            </a>
            <a href={LINK_DO_SUPORTE} className={buttonVariants({ variant: 'link' })}>
              Falar com o suporte
            </a>
          </>
        }
      />
    </Pagina>
  )
}
