import { describe, expect, it } from 'vitest'

import { lerContato, lerEmail } from './entrada'

describe('o que a pessoa digita na página de remoção', () => {
  it('lê celular e fixo com DDD, em qualquer pontuação, no formato do bloqueio', () => {
    expect(lerContato('(11) 90000-0009')).toEqual({
      ok: true,
      valor: { tipo: 'telefone', valor: '5511900000009', formatado: '(11) 90000-0009' },
    })
    expect(lerContato('+55 11 3000 0009')).toMatchObject({
      ok: true,
      valor: { tipo: 'telefone', valor: '551130000009', formatado: '(11) 3000-0009' },
    })
  })

  it('recusa telefone incompleto e campo vazio', () => {
    expect(lerContato('(11) 9000').ok).toBe(false)
    expect(lerContato('   ').ok).toBe(false)
  })

  it('com 14 dígitos é CNPJ, e só passa com os verificadores certos', () => {
    // CNPJ fictício, válido só no cálculo.
    expect(lerContato('11.222.333/0001-81')).toEqual({
      ok: true,
      valor: { tipo: 'cnpj', valor: '11222333000181', formatado: '11.222.333/0001-81' },
    })
    expect(lerContato('11.222.333/0001-82').ok).toBe(false)
    expect(lerContato('00000000000000').ok).toBe(false)
  })

  it('o e-mail é opcional, mas preenchido precisa ser e-mail', () => {
    expect(lerEmail('  ')).toEqual({ ok: true, valor: null })
    expect(lerEmail(' Pessoa@Exemplo.invalid ')).toEqual({
      ok: true,
      valor: 'pessoa@exemplo.invalid',
    })
    expect(lerEmail('pessoa@').ok).toBe(false)
  })
})
