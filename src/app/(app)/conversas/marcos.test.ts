import { describe, expect, it } from 'vitest'

import { pontoEmQuePassou } from './marcos'

const de = (...autores: string[]) => autores.map((autor) => ({ autor })) as { autor: 'bot' }[]

describe('pontoEmQuePassou', () => {
  it('fica depois do que a empresa escreveu e antes da primeira resposta do usuário', () => {
    expect(pontoEmQuePassou(de('bot', 'lead', 'bot', 'lead', 'usuario_plataforma', 'lead'))).toBe(4)
  })

  it('sem resposta do usuário ainda, fica no fim; sem mensagem do PJ Closer, não há marco', () => {
    expect(pontoEmQuePassou(de('bot', 'lead', 'lead'))).toBe(3)
    expect(pontoEmQuePassou(de('lead', 'usuario_aparelho'))).toBeNull()
  })
})
