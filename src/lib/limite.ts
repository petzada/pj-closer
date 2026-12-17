// Teto simples de pedidos por chave (conta) dentro de um isolado do Worker. Não é barreira exata
// (cada isolado conta à parte): só impede que uma tela com defeito, ou alguém insistindo, encha o
// banco ou o Sentry. Quem passa do teto é ignorado em silêncio.

export interface Limitador {
  /** `true` se ainda cabe; conta o pedido. */
  permitir(chave: string, agora?: number): boolean
}

export function limitador(maximo: number, janelaMs: number, chavesGuardadas = 2_000): Limitador {
  const contagens = new Map<string, { inicio: number; vezes: number }>()
  return {
    permitir(chave, agora = Date.now()) {
      const atual = contagens.get(chave)
      if (!atual || agora - atual.inicio >= janelaMs) {
        if (!atual && contagens.size >= chavesGuardadas) {
          // Esquece a chave mais antiga (o Map guarda a ordem de inserção).
          const primeira = contagens.keys().next().value
          if (primeira !== undefined) contagens.delete(primeira)
        }
        contagens.set(chave, { inicio: agora, vezes: 1 })
        return true
      }
      if (atual.vezes >= maximo) return false
      atual.vezes += 1
      return true
    },
  }
}
