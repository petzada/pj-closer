'use client'

// Erros que escapam do código de qualquer página (exceção solta, promessa rejeitada sem tratamento)
// vão para o Sentry pelo medidor, que passa pelo servidor (`POST /api/erros`): o DSN nunca vem ao
// navegador. Fica no layout raiz. Não desenha nada.
import { useEffect } from 'react'
import { medidorDasRotas } from '@/app/assinar/medicao'

export function ObservadorDeErros() {
  useEffect(() => {
    const medidor = medidorDasRotas()
    function aoErrar(evento: ErrorEvent) {
      // "Script error." sem detalhe: erro de outro domínio (o navegador esconde o resto).
      const erro =
        evento.error ?? new Error(evento.message || 'Script error.', { cause: evento.filename })
      medidor.erro(erro, { tipo_de_falha: 'excecao' })
    }
    function aoRejeitar(evento: PromiseRejectionEvent) {
      medidor.erro(evento.reason, { tipo_de_falha: 'promessa' })
    }
    window.addEventListener('error', aoErrar)
    window.addEventListener('unhandledrejection', aoRejeitar)
    return () => {
      window.removeEventListener('error', aoErrar)
      window.removeEventListener('unhandledrejection', aoRejeitar)
    }
  }, [])
  return null
}
