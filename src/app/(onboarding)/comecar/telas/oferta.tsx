// O que sobrou do passo da oferta em telas: a criação de vendedor (`(vendedor)/.../criacao.tsx`) usa
// os textos da entrevista na voz do PJ Closer. O começo pergunta o que você vende na conversa
// (`../conversa.tsx`).

/**
 * Os textos da entrevista vivem em `shared/agente/entrevista.ts` (a Conta usa os mesmos) e ainda
 * dizem "o assistente". Na tela, quem fala é o PJ Closer (DESIGN.md, "Vocabulário").
 */
export function naVozDoPjCloser(texto: string): string {
  return texto.replace(/\b([oO]) assistente\b/g, '$1 PJ Closer')
}
