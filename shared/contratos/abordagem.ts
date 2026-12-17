// Mensagem de abordagem escrita pelo próprio usuário (decisão do fundador, 30/11/2026). A campanha
// segue com um estilo (`campanhas.estilo`); quando tem `abordagem_propria`, a primeira mensagem sai
// do texto do usuário em vez de ser escrita do zero pela IA. Retomada, respostas e passagem seguem
// com a IA.

/**
 * `variar`: só a abertura muda de empresa para empresa (a saudação e o jeito de chamar a empresa);
 * o resto sai como o usuário escreveu (desde o #466, 08/12/2026). `exato`: sai como o usuário
 * escreveu, só com as variáveis trocadas (aumenta o risco de restrição do WhatsApp; a tela avisa).
 */
export const MODOS_DA_ABORDAGEM_PROPRIA = ['variar', 'exato'] as const
export type ModoDaAbordagemPropria = (typeof MODOS_DA_ABORDAGEM_PROPRIA)[number]

/** Quantas versões o usuário pode escrever; o bot alterna entre elas. */
export const MAXIMO_DE_VERSOES = 3

export interface AbordagemPropria {
  modo: ModoDaAbordagemPropria
  /** De 1 a `MAXIMO_DE_VERSOES` textos, com variáveis como `{empresa}`. */
  versoes: string[]
}
