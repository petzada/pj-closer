/**
 * Fonte de aleatoriedade: devolve um número em [0, 1), como `Math.random`. Entra sempre como
 * parâmetro, para que as regras sejam puras e os testes, determinísticos.
 */
export type Aleatorio = () => number

/** Inteiro sorteado entre `minimo` e `maximo`, os dois incluídos. */
export function sortearEntre(aleatorio: Aleatorio, minimo: number, maximo: number): number {
  const valor = aleatorio()
  // protege contra fontes que devolvem 1 ou valores fora de [0, 1)
  const fracao = Number.isFinite(valor) ? Math.min(Math.max(valor, 0), 1 - Number.EPSILON) : 0
  return minimo + Math.floor(fracao * (maximo - minimo + 1))
}
