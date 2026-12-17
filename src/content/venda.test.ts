import { describe, expect, it } from 'vitest'

import { COMPARACAO, FRASE_CENTRAL, PLANOS, textoDaPaginaDeVenda } from './venda'

// Os critérios de aceite da página de venda (RF62; PRD, seção 4): o que ela nunca promete.
describe('texto da página de venda', () => {
  const texto = textoDaPaginaDeVenda()
  const frases = texto.split(/\n|(?<=[.!?])\s+/)

  it('traz a frase central sem mexer', () => {
    expect(FRASE_CENTRAL).toBe('Acha as empresas, chama no WhatsApp e põe a reunião na sua agenda.')
  })

  it('nunca promete fechamento', () => {
    // A única menção a fechar é para dizer que quem fecha é o cliente.
    const comFechamento = frases.filter((frase) =>
      /fech|venda garantid|contrato assinad/i.test(frase),
    )
    expect(comFechamento).toEqual(['O PJ Closer marca a reunião; quem fecha é você.'])
  })

  it('nunca promete devolução em 14 dias: os 14 dias são só o prazo esperado da 1ª reunião', () => {
    const com14Dias = frases.filter((frase) => /14\s*dias/i.test(frase))
    expect(com14Dias).toEqual(['1ª reunião esperada em até 14 dias.'])
    expect(com14Dias.join(' ')).not.toMatch(/devol|reembols|dinheiro|volta/i)
  })

  it('toda frase de garantia ou devolução leva "dentro das condições"', () => {
    const deGarantia = frases.filter((frase) => /devolv|volta se|reembols/i.test(frase))
    expect(deGarantia.length).toBeGreaterThan(0)
    for (const frase of deGarantia) expect(frase).toContain('dentro das condições')
  })

  it('publica os três preços e compara só preço mensal, sem custo por reunião', () => {
    expect(PLANOS.map((plano) => plano.preco)).toEqual(['R$ 297', 'R$ 697', 'R$ 1.497'])
    expect(COMPARACAO.colunas.map((coluna) => coluna.valor)).toEqual([
      'a partir de R$ 297',
      'R$ 2,5 mil a 15 mil',
      'R$ 8 mil a 9,5 mil',
    ])
    expect(texto).not.toMatch(/por reunião/i)
    expect(texto).toContain('sem fidelidade')
  })
})
