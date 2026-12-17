import { describe, expect, it } from 'vitest'
import { CONVERSAS_NA_LISTA, lerPedidoDeAssumir, textoDaRespostaDoAssumir } from './assumir'

const CODIGO = '3f2a9c1b7d'

describe('lerPedidoDeAssumir', () => {
  it('lê "assumo" sozinho, com código ou com o link da conversa', () => {
    expect(lerPedidoDeAssumir('Assumo!')).toEqual({ codigo: null })
    expect(lerPedidoDeAssumir('eu assumo a conversa')).toEqual({ codigo: null })
    expect(lerPedidoDeAssumir(`assumo ${CODIGO}`)).toEqual({ codigo: CODIGO })
    expect(lerPedidoDeAssumir(`Assumo #${CODIGO.toUpperCase()}`)).toEqual({ codigo: CODIGO })
    expect(lerPedidoDeAssumir(`assumo https://pjcloser.com/c/${CODIGO}`)).toEqual({
      codigo: CODIGO,
    })
  })

  it('sem código, usa o da mensagem citada (o aviso ou a ficha)', () => {
    const citada = `Interessado: Padaria Exemplo. Abrir: https://pjcloser.com/c/${CODIGO}`
    expect(lerPedidoDeAssumir('assumo', citada)).toEqual({ codigo: CODIGO })
    // O código escrito vale mais que o da citação.
    expect(lerPedidoDeAssumir('assumo 0123456789', citada)).toEqual({ codigo: '0123456789' })
  })

  it('o resto não é pedido de assumir', () => {
    for (const texto of [
      'assumo que sim, pode marcar',
      'assumo amanhã',
      'ok',
      'vou assumir depois',
      'assumido',
    ])
      expect(lerPedidoDeAssumir(texto)).toBeNull()
  })
})

describe('textoDaRespostaDoAssumir', () => {
  it('com várias esperando, lista os códigos (no máximo alguns) e manda o resto à plataforma', () => {
    const conversas = Array.from({ length: CONVERSAS_NA_LISTA + 2 }, (_, i) => ({
      empresa: `Empresa ${i + 1}`,
      codigo: `${i}`.repeat(10),
    }))
    const texto = textoDaRespostaDoAssumir({ tipo: 'varias', conversas })
    expect(texto).toContain(`Há ${CONVERSAS_NA_LISTA + 2} conversas`)
    expect(texto).toContain('• Empresa 1: assumo 0000000000')
    expect(texto).not.toContain('Empresa 7')
    expect(texto).toContain('e mais 2 na plataforma')
  })
})
