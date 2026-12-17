// Recusa de acesso das rotas de API (`src/lib/acesso.ts`): 402 `{ erro, destino: '/assinar' }`
// quando falta assinatura ativa e 403 `{ erro, destino: '/comecar' }` quando falta terminar o
// onboarding ou aceitar os termos novos. Em vez de mostrar o erro, a tela leva a pessoa ao destino.
// Todo utilitário de `fetch` da área logada passa a resposta que falhou por aqui.

/**
 * Destino de uma recusa de acesso (402 ou 403 com `destino`), ou `null`. Só aceita caminho do
 * próprio PJ Closer (começa com uma barra só): o destino nunca leva para outro site.
 */
export function destinoDaRecusa(status: number, corpo: unknown): string | null {
  if (status !== 402 && status !== 403) return null
  if (typeof corpo !== 'object' || corpo === null) return null
  const destino = (corpo as { destino?: unknown }).destino
  if (typeof destino !== 'string' || !/^\/(?![\/\\])/.test(destino)) return null
  return destino
}

/**
 * Se a resposta é uma recusa de acesso com destino, manda a página para lá e devolve `true`. Quem
 * chama deixa a promessa do pedido em aberto (`emAberto()`), para a tela não piscar uma mensagem
 * de erro enquanto a página sai.
 */
export function sairParaODestinoDaRecusa(status: number, corpo: unknown): boolean {
  const destino = destinoDaRecusa(status, corpo)
  if (!destino) return false
  window.location.assign(destino)
  return true
}

/** Promessa que nunca termina: a página está saindo para o destino da recusa. */
export function emAberto<T>(): Promise<T> {
  return new Promise<T>(() => {})
}
