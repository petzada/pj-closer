// Erros do servidor da interface para o Sentry: o Next chama `onRequestError` em todo erro de tela
// (componente de servidor), ação de servidor e rota de API. O OpenNext carrega este arquivo no
// Worker. O envio é o mesmo das rotas com sessão (`src/lib/erros.ts`): envelope pela API do Sentry,
// mascarado, sem conta, usuário, IP, cabeçalho ou corpo. Sem SENTRY_DSN nada sai.
import type { Instrumentation } from 'next'

export const onRequestError: Instrumentation.onRequestError = async (erro, pedido, contexto) => {
  try {
    const { relatarErroDoPedido } = await import('./lib/erros')
    await relatarErroDoPedido(erro, pedido, contexto)
  } catch {
    // O relato nunca derruba o pedido.
  }
}
