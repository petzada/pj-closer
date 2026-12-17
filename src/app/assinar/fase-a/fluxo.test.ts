import { describe, expect, it } from 'vitest'

import { depoisDoCartao, pedidoMarcado, reais, resumoDoPedido } from './fluxo'

describe('a /assinar da fase A', () => {
  it('mostra o dinheiro como o mockup: sem centavos quando não há, com milhar', () => {
    expect(reais(89_400)).toBe('R$ 894')
    expect(reais(149_700)).toBe('R$ 1.497')
    expect(reais(9_750)).toBe('R$ 97,50')
  })

  it('resume o pedido com os extras e o total da tabela', () => {
    const { linhas, totalCentavos } = resumoDoPedido({
      plano: 'crescimento',
      agentesAdicionais: 1,
      pacotesDeEmpresasExtras: 2,
    })
    expect(linhas).toEqual([
      { texto: 'Plano Crescimento', valor: 'R$ 697' },
      { texto: '1 agente adicional', valor: 'R$ 197' },
      { texto: '+1.000 empresas abordadas', valor: 'R$ 194' },
    ])
    expect(totalCentavos).toBe(69_700 + 19_700 + 2 * 9_700)
  })

  it('abre marcado o último plano pago, depois o último pedido, depois o Inicial', () => {
    const ultimoPedido = {
      plano: 'escala' as const,
      agentesAdicionais: 0,
      pacotesDeEmpresasExtras: 1,
    }
    expect(
      pedidoMarcado({
        assinaturaPaga: { plano: 'crescimento', agentesAdicionais: 1, pacotesDeEmpresasExtras: 0 },
        ultimoPedido,
      }),
    ).toEqual({
      escolha: { plano: 'crescimento', agentesAdicionais: 1, pacotesDeEmpresasExtras: 0 },
      ultimoPlano: 'crescimento',
    })
    expect(pedidoMarcado({ assinaturaPaga: null, ultimoPedido })).toEqual({
      escolha: ultimoPedido,
      ultimoPlano: null,
    })
    // Plano herdado fora da tabela da fase A não marca nada.
    expect(
      pedidoMarcado({
        assinaturaPaga: { plano: 'completo', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 },
        ultimoPedido: null,
      }),
    ).toEqual({
      escolha: { plano: 'inicial', agentesAdicionais: 0, pacotesDeEmpresasExtras: 0 },
      ultimoPlano: null,
    })
  })

  it('leva cada resposta do cartão ao quadro certo', () => {
    expect(depoisDoCartao('paga')).toEqual({ ir: 'pago' })
    expect(depoisDoCartao('ja_paga')).toEqual({ ir: 'pago' })
    expect(depoisDoCartao('recusada')).toEqual({
      ir: 'pagamento',
      recado: { tipo: 'cartao_recusado' },
    })
    expect(depoisDoCartao('confirmando')).toEqual({ ir: 'confirmando' })
    expect(depoisDoCartao('em_analise')).toEqual({ ir: 'confirmando' })
    expect(depoisDoCartao('encerrado').ir).toBe('pagamento')
  })
})
